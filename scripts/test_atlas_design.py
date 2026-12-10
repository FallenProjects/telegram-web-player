#!/usr/bin/env python3
"""Frontend contracts, without Go, network or third-party packages.

Run: python -m unittest discover -s scripts -p 'test_atlas_design.py' -v
These checks protect application wiring; they do not prove live playback.
"""
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
import re
import json
import unittest
from urllib.parse import unquote, urlsplit

STATIC = Path(__file__).resolve().parents[1] / 'internal/webapp/static'


class Document(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.nodes = []
        self.feed(source)
        self.ids = {attrs['id']: (tag, attrs) for tag, attrs in self.nodes if 'id' in attrs}

    def handle_starttag(self, tag, attrs):
        self.nodes.append((tag, dict(attrs)))

    handle_startendtag = handle_starttag


def local_asset(value):
    path = unquote(urlsplit(value).path)
    return STATIC / path.removeprefix('/static/') if path.startswith('/static/') else None


class WebappDesignContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pages = {name: Document((STATIC / name).read_text()) for name in ('room.html', 'home.html', 'privacy.html')}
        cls.room = cls.pages['room.html']
        cls.baseline = json.loads((Path(__file__).parent / 'fixtures/atlas_dom_baseline.json').read_text())
        cls.app = (STATIC / 'app.js').read_text()
        cls.modules = [STATIC / 'app.js', *sorted((STATIC / 'js').glob('*.js'))]

    def test_atlas_tiles_use_real_search_and_branding(self):
        for name in self.pages:
            self.assertIn('Sylphira Music', (STATIC / name).read_text(), name)
        tiles = [attrs for _, attrs in self.room.nodes if 'atlas-territory' in attrs.get('class', '').split()]
        self.assertEqual(len(tiles), 4)
        for attrs in tiles:
            self.assertEqual(attrs.get('data-nav'), 'search')
            self.assertTrue(attrs.get('data-search-query', '').strip())
            self.assertTrue(attrs.get('aria-label', '').strip())
        for module in self.modules:
            self.assertNotIn('__fixture', module.read_text(), f'Test transport leaked into {module.name}')
            self.assertNotIn('NOT-A-VALID-SIGNATURE-TEST-ONLY', module.read_text())

    def test_baseline_ids_actions_and_permissions_preserved(self):
        self.assertGreater(len(self.baseline['ids']), 250)
        self.assertEqual(set(self.baseline['ids']) - self.room.ids.keys(), set())
        for identifier, original in self.baseline['ids'].items():
            with self.subTest(id=identifier):
                tag, attrs = self.room.ids[identifier]
                if identifier == 'music-audio':
                    # Explicit migration: preserve the original baseline fixture;
                    # one video element now plays both audio and video tracks.
                    self.assertEqual(original['tag'], 'audio')
                    self.assertEqual(tag, 'video')
                else:
                    self.assertEqual(tag, original['tag'])
                for key, value in original['attrs'].items():
                    self.assertEqual(attrs.get(key), value, f'{identifier}: changed {key}')
        actions = {a['data-action'] for _, a in self.room.nodes if 'data-action' in a}
        self.assertTrue(set(self.baseline['actions']) <= actions)
        permissions = sorted(a.get('data-action', '') + '|' + a['data-permission'] for _, a in self.room.nodes if 'data-permission' in a)
        for permission in self.baseline['permissions']:
            self.assertGreaterEqual(permissions.count(permission), self.baseline['permissions'].count(permission))

    def test_no_duplicate_ids_in_any_template(self):
        for name, doc in self.pages.items():
            with self.subTest(page=name):
                counts = Counter(a['id'] for _, a in doc.nodes if 'id' in a)
                self.assertEqual([key for key, count in counts.items() if count > 1], [])

    def test_application_required_id_arrays(self):
        # app.js deliberately throws for each member of these two lists.
        required = re.search(r'const ids\s*=\s*\[(.*?)\];', self.app, re.S)
        extras = re.search(r'Object\.fromEntries\(\[\.\.\.ids,(.*?)\]\.map', self.app, re.S)
        self.assertIsNotNone(required, 'Update contract extraction if the app registry changes')
        self.assertIsNotNone(extras, 'Update contract extraction if the app registry changes')
        assert required is not None and extras is not None
        ids = re.findall(r"['\"]([^'\"]+)['\"]", required[1])
        ids += [identifier for identifier in re.findall(r"['\"]([^'\"]+)['\"]", extras[1]) if '-' in identifier]
        shelf_types = re.search(r"\[([^\]]+)\]\.flatMap\(type => \[`home-\$\{type\}`, `home-\$\{type\}-items`\]\)", extras[1])
        self.assertIsNotNone(shelf_types, 'Update extraction when generated shelf IDs change')
        assert shelf_types is not None
        for kind in re.findall(r"['\"]([^'\"]+)['\"]", shelf_types[1]):
            ids.extend([f'home-{kind}', f'home-{kind}-items'])
        self.assertGreater(len(ids), 180, 'The registry must not silently stop being parsed')
        self.assertEqual(set(ids) - self.room.ids.keys(), set())

    def test_literal_module_id_references_exist(self):
        for module in self.modules:
            references = set(re.findall(r'getElementById\([\'\"]([^\'\"]+)[\'\"]\)', module.read_text()))
            with self.subTest(module=module.name):
                self.assertEqual(references - self.room.ids.keys(), set())

    def test_module_imports_resolve(self):
        for module in self.modules:
            for specifier in re.findall(r'\bfrom\s+[\'\"]([^\'\"]+)[\'\"]', module.read_text()):
                if specifier.startswith('.'):
                    with self.subTest(module=module.name, dependency=specifier):
                        self.assertTrue((module.parent / specifier).is_file())

    def test_template_static_assets_and_svg_symbols_resolve(self):
        symbols = set(re.findall(r'<symbol\b[^>]*\bid="([^"]+)"', (STATIC / 'assets/icons.svg').read_text()))
        for name, doc in self.pages.items():
            for tag, attrs in doc.nodes:
                for key in ('src', 'href'):
                    value = attrs.get(key, '')
                    asset = local_asset(value)
                    if asset is None:
                        continue
                    with self.subTest(page=name, asset=value):
                        self.assertTrue(asset.is_file(), f'Missing asset: {asset}')
                        if asset.name == 'icons.svg' and urlsplit(value).fragment:
                            self.assertIn(urlsplit(value).fragment, symbols)

    def test_stylesheet_entrypoints_and_import_assets(self):
        for name, doc in self.pages.items():
            entries = [a['href'] for t, a in doc.nodes if t == 'link' and a.get('rel') == 'stylesheet']
            self.assertTrue(entries, f'{name} has no stylesheet')
        for css in STATIC.glob('*.css'):
            for value in re.findall(r'url\(\s*[\'\"]?([^\)\'\"]+)', css.read_text()):
                asset = local_asset(value)
                if asset:
                    with self.subTest(stylesheet=css.name, asset=value):
                        self.assertTrue(asset.is_file())

    def test_mockup_font_is_bundled_and_shared(self):
        tokens = (STATIC / 'tokens.css').read_text()
        self.assertRegex(tokens, r'--font-ui:\s*[\"\']?Inter[\"\']?,')
        self.assertRegex(tokens, r'@font-face\s*\{[^}]*font-family:\s*[\"\']?Inter[\"\']?;[^}]*font-weight:\s*100 900;')
        font = STATIC / 'assets/fonts/inter-variable.ttf'
        self.assertEqual(font.read_bytes()[:4], b'\x00\x01\x00\x00')
        self.assertTrue((STATIC / 'assets/fonts/Inter-OFL.txt').is_file())

    def test_atlas_room_cascade_order(self):
        entries = [urlsplit(a['href']).path for t, a in self.room.nodes if t == 'link' and a.get('rel') == 'stylesheet']
        expected = ['/static/style.css', '/static/atlas-shell.css', '/static/atlas-music.css', '/static/atlas-panels.css', '/static/atlas-nowplaying.css']
        for t, attrs in self.room.nodes:
            if t == 'link' and urlsplit(attrs.get('href', '')).path in expected[1:]:
                version = 'v=2' if urlsplit(attrs['href']).path in ('/static/atlas-shell.css', '/static/atlas-nowplaying.css') else 'v=1'
                self.assertEqual(urlsplit(attrs['href']).query, version)
        for entry in expected:
            self.assertIn(entry, entries, 'Room must load the complete Atlas cascade')
        self.assertEqual([entry for entry in entries if entry in expected], expected)

    def test_accessibility_id_references_resolve(self):
        for name, doc in self.pages.items():
            for _, attrs in doc.nodes:
                for key in ('aria-labelledby', 'aria-describedby', 'aria-controls', 'for'):
                    for target in attrs.get(key, '').split():
                        with self.subTest(page=name, attribute=key, target=target):
                            self.assertIn(target, doc.ids)

    def test_session_and_private_panels_start_closed(self):
        self.assertIn('hidden', self.room.ids['app'][1])
        body = next(a for t, a in self.room.nodes if t == 'body')
        self.assertIn('session-blocked', body.get('class', '').split())
        self.assertNotIn('hidden', self.room.ids['session-notice'][1])
        for tag, attrs in self.room.nodes:
            if tag == 'dialog':
                self.assertNotIn('open', attrs, attrs.get('id'))
            if 'workspace-view' in attrs.get('class', '').split() and attrs.get('id') != 'home-view':
                self.assertIn('hidden', attrs, attrs.get('id'))
        for section in ('account', 'partner', 'playback', 'appearance', 'room'):
            nodes = [a for _, a in self.room.nodes if a.get('data-settings-section') == section]
            self.assertEqual(len(nodes), 1, section)
            self.assertIn('hidden', nodes[0], section)

    def test_permission_and_interaction_contracts(self):
        for identifier, permission in {'play-button': 'control', 'player-seek': 'control', 'repeat-select': 'settings', 'autoplay-toggle': 'settings'}.items():
            self.assertEqual(self.room.ids[identifier][1].get('data-permission'), permission)
        actions = {a['data-action'] for _, a in self.room.nodes if 'data-action' in a}
        self.assertTrue({'play-pause', 'skip-track', 'open-chat', 'open-voice', 'open-listeners', 'open-settings', 'write-access', 'clear-queue', 'stop-room'} <= actions)
        self.assertEqual(self.room.ids['music-audio'][0], 'video')
        for target in ('chat-panel', 'voice-panel', 'listeners-panel', 'room-admin-settings', 'group-chat-settings'):
            self.assertIn(target, self.room.ids)
        for _, attrs in self.room.nodes:
            if attrs.get('data-action') in ('open-chat', 'open-voice') and 'aria-expanded' in attrs:
                self.assertEqual(attrs['aria-expanded'], 'false')
    def test_single_video_engine_preserves_room_permissions(self):
        tag, media = self.room.ids['music-audio']
        self.assertEqual(tag, 'video')
        self.assertIn('playsinline', media)
        self.assertNotIn('controls', media, 'Native controls bypass server permission checks')
        self.assertNotIn('autoplay', media, 'Listening must follow explicit local opt-in')
        self.assertNotIn('muted', media, 'The single engine supplies video audio too')
        engines = [attrs for tag, attrs in self.room.nodes if tag in ('audio', 'video')]
        self.assertEqual([node.get('id') for node in engines], ['music-audio'])
        controls = [attrs for _, attrs in self.room.nodes if attrs.get('data-action') == 'toggle-video']
        self.assertEqual(len(controls), 1)
        self.assertNotIn('data-permission', controls[0], 'Local display toggle is allowed for listeners')
        self.assertIn('aria-pressed', controls[0])
        self.assertTrue(controls[0].get('aria-label'))
        self.assertIn('hidden', self.room.ids['player-video-controls'][1])
        for identifier in ('play-button', 'player-seek'):
            self.assertEqual(self.room.ids[identifier][1].get('data-permission'), 'control')

    def test_video_wire_contract_is_backward_compatible(self):
        # Contract only, not evidence of downloading from any external provider.
        player = (STATIC.parents[0] / 'player.go').read_text()
        track = re.search(r'type TrackData struct\s*\{(.*?)\n\}', player, re.S)
        self.assertIsNotNone(track)
        assert track is not None
        self.assertRegex(track[1], r'IsVideo\s+bool\s+`json:"isVideo"`')
        self.assertRegex(track[1], r'VideoURL\s+string\s+`json:"videoUrl,omitempty"`')
        self.assertRegex(track[1], r'AudioURL\s+string\s+`json:"audioUrl,omitempty"`')
        playback = (STATIC / 'js/playback.js').read_text()
        self.assertIn('track.videoUrl', playback)
        self.assertIn('track.audioUrl', playback)
        self.assertRegex(playback, r'safeURL\(track\.videoUrl\)')
        self.assertRegex(playback, r'safeURL\(track\.audioUrl\)')
        self.assertNotRegex(playback, r'new\s+Audio\s*\(')
        self.assertNotRegex(self.app, r'createElement\([\'\"](?:audio|video)[\'\"]\)')


if __name__ == '__main__':
    unittest.main(verbosity=2)
