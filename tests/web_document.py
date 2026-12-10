import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "audio"))
from web_document import extract_html


class Extraction(unittest.TestCase):
    def test_visible_text_and_entities(self):
        html = '<title>My résumé</title><nav>menu</nav><script>secret()</script><style>css</style><article><h1>Engineer &amp; analyst</h1><p>' + 'Built data pipelines. ' * 8 + '</p><p>Measured &lt; 10 ms.</p></article><footer>footer</footer>'
        text = extract_html(html.encode())
        self.assertIn('Engineer & analyst', text)
        self.assertIn('Measured < 10 ms.', text)
        for hidden in ['secret', 'menu', 'footer', 'css']:
            self.assertNotIn(hidden, text)

    def test_access_walls_and_empty_pages(self):
        for title in ['LinkedIn Login', 'Sign In | LinkedIn', 'Just a moment...', '登入']:
            with self.assertRaises(ValueError):
                extract_html(('<title>' + title + '</title><p>' + 'Legal terms. ' * 50 + '</p>').encode())
        with self.assertRaises(ValueError):
            extract_html(b'<div id="app"></div>')

    def test_no_silent_truncation(self):
        with self.assertRaises(ValueError):
            extract_html(('<p>' + 'a' * 100001 + '</p>').encode())


if __name__ == '__main__':
    unittest.main()
