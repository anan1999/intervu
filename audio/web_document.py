"""Extract public HTML without executing scripts or following page instructions."""
from html.parser import HTMLParser
import re


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = []
        self.parts = []
        self.title = []
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "svg", "nav", "footer"):
            self.skip.append(tag)
        if tag == "title":
            self.in_title = True
        if not self.skip and tag in ("p", "div", "br", "li", "h1", "h2", "h3", "section", "article", "tr"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if self.skip and tag == self.skip[-1]:
            self.skip.pop()
        if tag == "title":
            self.in_title = False
        if not self.skip and tag in ("p", "div", "li", "section", "article", "td"):
            self.parts.append("\n")

    def handle_data(self, data):
        if self.in_title:
            self.title.append(data)
        elif not self.skip:
            self.parts.append(data)


def extract_html(raw):
    charset = re.search(br'charset\s*=\s*["\']?([\w-]+)', raw[:8192], re.I)
    encoding = charset.group(1).decode("ascii") if charset else "utf-8"
    try:
        source = raw.decode(encoding, errors="replace")
    except LookupError:
        source = raw.decode("utf-8", errors="replace")
    page = Page()
    page.feed(source)
    text = "\n".join(line.strip() for line in "".join(page.parts).splitlines() if line.strip())
    title = "".join(page.title).lower()
    if len(text) < 80 or any(s in title for s in ("sign in", "log in", "login", "authwall", "access denied", "security verification", "just a moment", "登入", "驗證")):
        raise ValueError("網站要求登入或沒有足夠的公開文字。請貼上內容或匯入 PDF。 / Sign-in or unavailable content; paste text or import PDF.")
    if len(text) > 100000:
        raise ValueError("網頁文字超過十萬字元，請貼上需要的段落 / Page too long; paste the relevant section.")
    return text
