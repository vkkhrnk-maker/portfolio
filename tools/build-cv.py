#!/usr/bin/env python3
"""Build cv.html and cv-print.html (and optionally the PDF) from cv.md.

cv.md is the one place the CV text lives. The page and the print sheet render
the same parsed content into different markup — the page into the site's
.cv__* classes, the sheet into the compact print classes — so the two can no
longer drift the way the English and Russian copies once did.

    python3 tools/build-cv.py          # rewrite cv.html and cv-print.html
    python3 tools/build-cv.py --pdf    # ...and re-render the PDF via Chrome

The parser is deliberately strict: anything it cannot place raises with the
line number and what it expected, rather than silently dropping a bullet.
"""
import argparse
import hashlib
import html
import os
import re
import subprocess
import sys
from urllib.parse import urljoin

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "cv.md")
PAGE_OUT = os.path.join(ROOT, "cv.html")
PRINT_OUT = os.path.join(ROOT, "cv-print.html")
PDF_OUT = os.path.join(ROOT, "Victoria-Kukharenko-Product-Designer-CV.pdf")
PAGE_TPL = os.path.join(ROOT, "tools", "cv-page.template.html")
PRINT_TPL = os.path.join(ROOT, "tools", "cv-print.template.html")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# The Russian CV. Same parser, same grammar, same section keys — only the
# values and the rendered labels differ, so the two cannot drift structurally.
# Both web pages link to the same English PDF.
RU_SRC = os.path.join(ROOT, "cv.ru.md")
RU_PAGE_OUT = os.path.join(ROOT, "ru", "cv.html")
RU_PAGE_TPL = os.path.join(ROOT, "tools", "cv-page.ru.template.html")

KNOWN_SECTIONS = {"Summary", "Experience", "Skills", "Mentoring", "Education", "Languages"}

# Section names in the source are structure, not display text. These are what
# the reader actually sees.
LABELS = {
    "en": {"experience": "Experience", "skills": "Skills", "mentoring": "Mentoring",
           "education": "Education",
           "download": "Download PDF", "prefix": ""},
    "ru": {"experience": "Опыт", "skills": "Навыки", "mentoring": "Менторство",
           "education": "Образование",
           "download": "Скачать PDF — на английском", "prefix": "../"},
}

# The screen each case shows beside its role, keyed by the href of the Cases:
# line. "phone" goes in the homepage's iPhone shell, "monitor" in the window
# one. They are the homepage cards' own stills, cut down to 480 / 1200 px wide.
SHOTS = {
    "syno.html": ("monitor", "cv-syno.webp", 1200, 675),
    "hooh.html": ("phone", "cv-hooh-mvp.webp", 480, 1045),
    "hooh-fill.html": ("phone", "cv-hooh-workspace.webp", 480, 1045),
    "itab-specialists.html": ("phone", "cv-itab-consultations.webp", 480, 1045),
    "itab.html": ("phone", "cv-itab-card.webp", 480, 1045),
}

ARROW = ('<svg class="icon-arrow" viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">'
         '<path d="M3 13 13 3M4.5 3H13v8.5" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>')


class SourceError(Exception):
    """A line in cv.md that the builder will not guess at."""


def fail(lineno, line, expected):
    raise SourceError(
        f"cv.md line {lineno}: {expected}\n"
        f"  got: {line.strip()!r}\n"
        f"  see the comment at the top of cv.md for the format."
    )


# ---------------------------------------------------------------- parsing

def parse(text):
    """cv.md -> a dict of plain data. No HTML here; renderers do that."""
    doc = {"name": "", "role": "", "meta": {}, "summary": "",
           "experience": [], "skills": [], "mentoring": [], "education": [],
           "languages": ""}
    section = None
    role = None
    # Strip the leading HTML comment block that documents the format.
    text = re.sub(r"^<!--.*?-->\s*", "", text, flags=re.S)

    for lineno, raw in enumerate(text.splitlines(), start=1):
        line = raw.rstrip()
        if not line.strip():
            continue

        if line.startswith("# "):
            doc["name"] = line[2:].strip()
            section = "head"
        elif line.startswith("## "):
            title = line[3:].strip()
            if section == "head" and not doc["role"]:
                doc["role"] = title          # the ## right after the name
            elif title in KNOWN_SECTIONS:
                section = title
                role = None
            else:
                fail(lineno, line,
                     f"unknown section. Expected one of {sorted(KNOWN_SECTIONS)}")
        elif line.startswith("### "):
            if section != "Experience":
                fail(lineno, line, "a ### role heading only belongs under ## Experience")
            role = {"title": line[4:].strip(), "dates": "", "meta": "",
                    "bullets": [], "cases": []}
            doc["experience"].append(role)
        elif section == "head":
            key, sep, value = line.partition(":")
            if not sep:
                fail(lineno, line, "expected a 'Key: value' contact line")
            doc["meta"][key.strip()] = value.strip()
        elif section == "Summary":
            doc["summary"] = line.strip()
        elif section == "Languages":
            doc["languages"] = line.strip()
        elif section == "Experience":
            if role is None:
                fail(lineno, line, "content before the first ### role heading")
            if line.startswith("**") and line.endswith("**"):
                if role["dates"]:
                    fail(lineno, line, "this role already has a **dates · meta** line")
                inner = line[2:-2]
                dates, sep, meta = inner.partition("·")
                role["dates"] = dates.strip()
                role["meta"] = meta.strip()
            elif line.startswith("- "):
                role["bullets"].append(line[2:].strip())
            elif line.startswith("Cases:"):
                # [page label](href "sheet label") — the optional quoted title is
                # what the print sheet shows; the page keeps its button label.
                for label, href, short in re.findall(
                        r'\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]+)")?\)', line):
                    role["cases"].append({"label": label, "href": href,
                                          "short": short or label})
                if not role["cases"]:
                    fail(lineno, line, "a Cases: line needs at least one [label](url)")
            else:
                fail(lineno, line, "expected **dates · meta**, a '- bullet', or a 'Cases:' line")
        elif section in ("Skills", "Mentoring", "Education"):
            m = re.match(r"^\*\*(.+?)\*\*\s+—\s+(.+)$", line)
            if not m:
                fail(lineno, line, "expected '**Label** — body'")
            doc[section.lower()].append({"label": m.group(1).strip(),
                                         "body": m.group(2).strip()})
        else:
            fail(lineno, line, "content before the first ## section")

    missing = [k for k in ("name", "role", "summary") if not doc[k]]
    if missing:
        raise SourceError(f"cv.md is missing: {', '.join(missing)}")
    for r in doc["experience"]:
        if not r["dates"]:
            raise SourceError(f"cv.md: role {r['title']!r} has no **dates** line")
    return doc


# ------------------------------------------------------------- rendering

def inline(text):
    """The only inline markup the CV uses: **bold**. Everything else escapes.

    Straight apostrophes become typographic ones on the way out, so cv.md can
    be typed however is convenient. The page would get this from typographer.js
    anyway; the print sheet does not load it, and the PDF is the copy that ends
    up attached to an application.
    """
    out = html.escape(text, quote=False)
    out = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", out)
    out = re.sub(r"(?<=\w)'(?=\w)", "’", out)
    return out


def summary_html(doc, absolute=False):
    """Render case links in the summary and resolve them for offline PDF readers."""
    parts = re.split(r"\[([^\]]+)\]\(([^)\s]+)\)", doc["summary"])
    result = [inline(parts[0])]
    for label, href, tail in zip(parts[1::3], parts[2::3], parts[3::3]):
        if absolute:
            href = urljoin(doc["meta"]["Portfolio"], href)
        result.extend((link(href, inline(label)), inline(tail)))
    return "".join(result)


def bind_dashes(escaped):
    """Keep a spaced dash or middle dot on the line of the word before it.

    A line that opens with "—" or "·" reads as a broken sentence, and Russian
    typography rules it out. The site pages get no typographer.js pass, so the
    page text binds its dashes here. The print sheet is left alone: its text
    layer is what an ATS reads.
    """
    return escaped.replace(" — ", "&nbsp;— ").replace(" · ", "&nbsp;· ")


def bind_words(rendered):
    """Keep hyphenated words and "6 weeks" in one piece.

    A browser breaks a line at any hyphen, so "design-system" and "drop-offs"
    came apart across two lines. Runs on rendered HTML and leaves tags alone.
    """
    def words(run):
        run = re.sub(r"(?<![\w-])\w+(?:-\w+)+(?![\w-])", r'<span class="cv__nb">\g<0></span>', run)
        return re.sub(r"(\d\+?) (?=[^\W\d]|<span)", r"\1&nbsp;", run)
    return "".join(part if part.startswith("<") else words(part)
                   for part in re.split(r"(<[^>]+>)", rendered))


def split_title(title):
    """'Role — Company' -> (role, company): the page sets them apart."""
    role, sep, company = title.rpartition(" — ")
    if not sep:
        raise SourceError(f"role {title!r}: expected '### Role — Company'")
    return role, company


def works_html(cases, prefix):
    """The case links as pictures of the work: the plate and its label are one link."""
    out = []
    for c in cases:
        if c["href"] not in SHOTS:
            raise SourceError(f"no picture for the case {c['href']!r}: add it to SHOTS in build-cv.py")
        kind, name, w, h = SHOTS[c["href"]]
        shell = "project-card__phone-video" if kind == "phone" else "cv__monitor"
        head, _, last = inline(c["label"]).rpartition(" ")
        out += [f'              <a class="cv__work cv__work--{kind}" href="{html.escape(c["href"])}">',
                f'                <span class="cv__plate"><span class="{shell}"><img src="{prefix}assets/{name}" alt="" width="{w}" height="{h}" loading="lazy" decoding="async"></span></span>',
                f'                <span class="cv__work-label">{head} <span class="cv__nb">{last}{ARROW}</span></span>',
                '              </a>']
    return out


def page_body(doc, lang="en"):
    """The site page: .cv__* classes, styled by the CV block in styles.css."""
    L = LABELS[lang]
    p = []
    a = p.append

    def text(s):
        return bind_words(bind_dashes(inline(s)))

    a('      <header class="cv__hero">')
    a('        <p class="cv__eyebrow">CV</p>')
    # The headline is the one line written for the page rather than the sheet.
    headline = doc["meta"].get("Headline", doc["role"])
    a(f'        <h1 class="cv__title">{nbsp_last(bind_dashes(inline(headline)))}</h1>')
    a(f'        <p class="cv__summary">{bind_words(bind_dashes(summary_html(doc)))}</p>')
    a('        <div class="cv__actions">')
    a('          <!-- ?v= is bumped whenever the PDF is re-rendered from cv-print.html,')
    a('               since it is replaced in place and would otherwise stay cached. -->')
    a(f'          <a class="btn btn--dark cv__download" href="{L["prefix"]}{os.path.basename(PDF_OUT)}?v={pdf_version()}" download>')
    a('            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">')
    a('              <path fill="currentColor" d="M12 16 7 11l1.4-1.4 2.6 2.6V4h2v8.2l2.6-2.6L17 11l-5 5zm-7 4v-2h14v2H5z"/>')
    a('            </svg>')
    a(f'            <span>{L["download"]}</span>')
    a('          </a>')
    a(f'          <a class="btn btn--light" href="mailto:{doc["meta"]["Email"]}">{doc["meta"]["Email"]}</a>')
    # Telegram sits beside the email as the same white pill, the way the site's
    # contact links do (owner's call, 20 Nov 2026). The print sheet leaves it
    # out of the English PDF on purpose.
    tg = doc["meta"].get("Telegram", "").lstrip("@")
    if tg:
        a(f'          <a class="btn btn--light" href="https://t.me/{html.escape(tg)}" target="_blank" rel="noopener">Telegram</a>')
    a('        </div>')
    # The sidebar's facts. It is hidden below 1200px, and the location and the
    # languages went missing with it: phones get them here, as on the cases.
    a('        {{META}}')
    a('      </header>')
    a('')
    # The company leads each row and the role sits in the next column: with
    # "Product Designer" in front, four headings in a row opened the same.
    a(f'      <section aria-label="{L["experience"]}">')
    for r in doc["experience"]:
        role, company = split_title(r["title"])
        a('')
        a('        <article class="cv__row">')
        a(f'          <h2 class="cv__company">{inline(company)}</h2>')
        a('          <div class="cv__role">')
        a('            <div class="cv__role-head">')
        a(f'              <h3 class="cv__role-title">{text(role)}</h3>')
        a(f'              <p class="cv__role-dates">{bind_dashes(inline(sentence_case(r["dates"])))}</p>')
        a('            </div>')
        if r["meta"]:
            a(f'            <p class="cv__role-meta">{text(sentence_case(r["meta"]))}</p>')
        a(f'            <div class="cv__detail{" cv__detail--works" if r["cases"] else ""}">')
        a('              <ul class="cv__list">')
        for b in r["bullets"]:
            a(f'                <li>{text(b)}</li>')
        a('              </ul>')
        if r["cases"]:
            a('              <div class="cv__works">')
            p.extend(works_html(r["cases"], L["prefix"]))
            a('              </div>')
        a('            </div>')
        a('          </div>')
        a('        </article>')
    a('      </section>')

    for key, heading, anchor in (("skills", L["skills"], "cv-skills"),
                                 ("mentoring", L["mentoring"], "cv-mentoring"),
                                 ("education", L["education"], "cv-education")):
        if not doc[key]:
            continue
        a('')
        a(f'      <section class="cv__row cv__section" aria-labelledby="{anchor}">')
        a(f'        <h2 class="cv__section-title" id="{anchor}">{heading}</h2>')
        a('        <dl class="cv__defs">')
        for row in doc[key]:
            a('          <div class="cv__def">')
            a(f'            <dt>{text(row["label"])}</dt>')
            a(f'            <dd>{text(row["body"])}</dd>')
            a('          </div>')
        a('        </dl>')
        a('      </section>')

    # No closing block of its own: the page ends on the site's big contact
    # button, which lives in the templates exactly as on the case pages. The
    # old "Get in touch" line and its three pills repeated the email in the
    # hero and the Telegram link in the sidebar.
    return "\n".join(p)


def print_body(doc):
    """The A4 sheet: single column, real text, nothing an ATS parser trips on."""
    p = []
    a = p.append
    m = doc["meta"]
    a('  <header>')
    a('    <div class="ident">')
    a(f'      <h1 class="name">{inline(doc["name"])}</h1>')
    a(f'      <p class="role">{inline(doc["role"])}</p>')
    a(f'      <p class="based">{inline(m["Based"])}</p>')
    a('    </div>')
    # Every contact is a live link: the PDF is read on screen far more often
    # than on paper, and the portfolio is the one link a designer's CV exists for.
    # One per line, right-aligned beside the name: the portfolio first, the
    # email last; the time zone sits under the role on the left. Telegram is
    # left off the English sheet (her call, 20 Oct 2026): it stays on the site. Still plain text in reading order, so ATS parsing is unchanged.
    a('    <p class="contacts">')
    a(f'      <span>{link(m["Portfolio"], inline(strip_scheme(m["Portfolio"])))}</span><br>')
    a(f'      <span>{link(m["LinkedIn"], inline(strip_scheme(m["LinkedIn"])))}</span><br>')
    a(f'      <span>{link("mailto:" + m["Email"], inline(m["Email"]))}</span>')
    a('    </p>')
    a('  </header>')
    a('')
    a('  <h2>Summary</h2>')
    a(f'  <p>{summary_html(doc, absolute=True)}</p>')
    a('')
    a('  <h2>Experience</h2>')
    for r in doc["experience"]:
        a('')
        a('  <div class="role-block">')
        a('    <div class="role-head">')
        a(f'      <div class="role-title">{inline(r["title"])}</div>')
        a(f'      <div class="role-dates">{inline(r["dates"])}</div>')
        a('    </div>')
        # Keep the case links with the role metadata. Hrefs are absolute:
        # a relative link in a PDF that has been
        # mailed on resolves against nothing. The visible text is the case's
        # short name from cv.md; a file path meant nothing on paper or to a parser.
        meta = inline(sentence_case(r["meta"])) if r["meta"] else ""
        if r["cases"]:
            links = ", ".join(
                link(urljoin(m["Portfolio"], c["href"]), inline(c["short"]))
                for c in r["cases"])
            links = f'<span class="cases">Case{"s" if len(r["cases"]) > 1 else ""}: {links}</span>'
            meta = f'{meta} <span class="sep">·</span> {links}' if meta else links
        if meta:
            a(f'    <div class="role-meta">{meta}</div>')
        if r["bullets"]:
            a('    <ul>')
            for b in r["bullets"]:
                # ** lifts one fact per role on the web page only.
                a(f'      <li>{inline(b.replace("**", ""))}</li>')
            a('    </ul>')
        a('  </div>')
    a('')
    a('  <h2>Skills</h2>')
    a('  <div class="skills">')
    for row in doc["skills"]:
        a(f'    <p><b>{inline(row["label"])}:</b> {inline(row["body"])}</p>')
    a('  </div>')
    a('')
    if doc["mentoring"]:
        a('')
        a('  <h2>Mentoring</h2>')
        a('  <div class="skills">')
        for row in doc["mentoring"]:
            a(f'    <p><b>{inline(row["label"])}:</b> {inline(row["body"])}</p>')
        a('  </div>')
    a('')
    a('  <h2>Education</h2>')
    a('  <div class="skills">')
    for row in doc["education"]:
        # Rows are "Design", "University": the label leads, as in Skills.
        a(f'    <p><b>{inline(row["label"])}:</b> {inline(row["body"])}</p>')
    a('  </div>')
    a('')
    a('  <h2>Languages</h2>')
    a(f'  <p>{inline(doc["languages"])}</p>')
    return "\n".join(p)


def sentence_case(text):
    """The sheet's meta line opens the block, so it starts with a capital."""
    return text[:1].upper() + text[1:] if text else text


def strip_scheme(url):
    """Printed URLs carry no scheme or www; the href keeps the full address."""
    return re.sub(r"^https?://(www\.)?|/$", "", url)


def link(href, text):
    """An <a> around already-rendered text."""
    return f'<a href="{html.escape(href)}">{text}</a>'


def telegram_url(handle):
    """'@Name' in cv.md -> https://t.me/Name, so the handle lives in one place."""
    return "https://t.me/" + handle.strip().lstrip("@")


def nbsp_last(escaped):
    """Bind the headline's last two words so one never orphans onto its own line.

    Runs on already-escaped text, and writes the entity rather than a literal
    U+00A0: an invisible character in the source is unreadable for whoever
    edits this next.
    """
    head, sep, tail = escaped.rpartition(" ")
    return f"{head}&nbsp;{tail}" if sep else escaped


def pdf_version():
    """A short digest of the PDF, so the ?v= changes only when the file does.

    This was the mtime first, which looked equivalent and was not: git rewrites
    files on checkout, rebase and clone, so any branch operation bumped the
    version and left a spurious cv.html diff behind. Hashing the bytes means a
    rebuild that produces the same PDF produces the same link.
    """
    if not os.path.exists(PDF_OUT):
        return "0"
    digest = hashlib.sha256(open(PDF_OUT, "rb").read()).hexdigest()
    return digest[:8]


# ------------------------------------------------------------------ build

def asset_ref(filename):
    """Take the ?v= for a shared asset from index.html.

    cv.html would otherwise be the one page a `sed 's/v=311/v=312/' *.html`
    bump forgets — the template lives in tools/ and the generated file gets
    overwritten. Reading the version off index.html at build time means the CV
    page cannot lag behind the rest of the site.
    """
    index = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    m = re.search(re.escape(filename) + r"\?v=\d+", index)
    if not m:
        raise SourceError(f"index.html does not reference {filename}?v=N")
    return m.group(0)


def render(template_path, body, out_path):
    tpl = open(template_path, encoding="utf-8").read()
    if "{{BODY}}" not in tpl:
        raise SourceError(f"{template_path} has no {{{{BODY}}}} placeholder")
    # One wording for both copies of the facts: the phone block is the
    # template's own sidebar list.
    if "{{META}}" in body:
        meta = re.search(r'<dl class="case-meta">.*?</dl>', tpl, re.S)
        if not meta:
            raise SourceError(f'{template_path} has no sidebar <dl class="case-meta">')
        body = body.replace("{{META}}", meta[0].replace('"case-meta"', '"case-meta case-meta--mobile"').replace("\n", "\n  "))
    out = tpl.replace("{{BODY}}", body)
    out = out.replace("{{STYLES}}", asset_ref("styles.min.css"))
    out = out.replace("{{TYPOGRAPHER}}", asset_ref("typographer.js"))
    out = out.replace("{{PDF}}", os.path.basename(PDF_OUT))
    open(out_path, "w", encoding="utf-8").write(out)
    return out_path


def render_pdf(author):
    if not os.path.exists(CHROME):
        raise SourceError(f"Chrome not found at {CHROME} — cannot render the PDF")
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--no-pdf-header-footer",
                    "--virtual-time-budget=3000", f"--print-to-pdf={PDF_OUT}",
                    "file://" + PRINT_OUT],
                   check=True, capture_output=True)
    set_pdf_author(PDF_OUT, author)
    pages = len(re.findall(rb"/Type\s*/Page[^s]", open(PDF_OUT, "rb").read()))
    return pages


def set_pdf_author(path, author):
    """Write /Author into the PDF's Info dictionary.

    Chrome copies the page <title> into the PDF but has no way to set an
    author, so the file had none and macOS showed Chrome's user-agent string
    (the Creator) in its place. Rather than rewrite Chrome's output, this
    appends a standard PDF incremental update: a new copy of the Info object,
    a one-entry xref section, and a trailer whose /Prev points at the original.
    """
    data = open(path, "rb").read()
    at = data.rfind(b"trailer")
    tail = re.match(rb"trailer\s*<<(.*?)>>\s*startxref\s*(\d+)\s*%%EOF\s*$",
                    data[at:], re.S) if at >= 0 else None
    if not tail:
        raise SourceError("the PDF has no classic trailer — Chrome's output changed?")
    trailer, prev = tail.group(1).strip(), int(tail.group(2))
    ref = re.search(rb"/Info\s+(\d+)\s+(\d+)\s+R", trailer)
    if not ref:
        raise SourceError("the PDF trailer names no /Info dictionary")
    num, gen = int(ref.group(1)), int(ref.group(2))
    obj = re.search(rb"(?<![0-9])%d %d obj\s*<<(.*?)>>\s*endobj" % (num, gen), data, re.S)
    if not obj:
        raise SourceError(f"the PDF's Info object {num} {gen} R is missing")
    name = author.encode("latin-1")
    name = name.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")
    info = re.sub(rb"\s*/Author\s*\((?:\\.|[^\\)])*\)", b"", obj.group(1)).rstrip()
    if not data.endswith(b"\n"):
        data += b"\n"
    update = b"%d %d obj\n<<%s\n/Author (%s)>>\nendobj\n" % (num, gen, info, name)
    xref_at = len(data) + len(update)
    update += b"xref\n%d 1\n%010d %05d n \n" % (num, len(data), gen)
    update += b"trailer\n<<%s\n/Prev %d>>\nstartxref\n%d\n%%%%EOF\n" % (trailer, prev, xref_at)
    open(path, "wb").write(data + update)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pdf", action="store_true", help="also re-render the PDF")
    args = ap.parse_args()

    try:
        doc = parse(open(SRC, encoding="utf-8").read())
        render(PRINT_TPL, print_body(doc), PRINT_OUT)
        render(PAGE_TPL, page_body(doc), PAGE_OUT)
        ru = parse(open(RU_SRC, encoding="utf-8").read())
        os.makedirs(os.path.dirname(RU_PAGE_OUT), exist_ok=True)
        render(RU_PAGE_TPL, page_body(ru, "ru"), RU_PAGE_OUT)
    except SourceError as e:
        print(f"build-cv: {e}", file=sys.stderr)
        return 1

    roles = len(doc["experience"])
    bullets = sum(len(r["bullets"]) for r in doc["experience"])
    print(f"cv.html + cv-print.html: {roles} roles, {bullets} bullets, "
          f"{len(doc['skills'])} skills, {len(doc['education'])} education")
    if len(ru["experience"]) != roles:
        print(f"build-cv: WARNING — cv.ru.md has {len(ru['experience'])} roles "
              f"against cv.md's {roles}; the two CVs have drifted.", file=sys.stderr)
    print(f"ru/cv.html: {len(ru['experience'])} roles, "
          f"{sum(len(r['bullets']) for r in ru['experience'])} bullets")

    if args.pdf:
        try:
            pages = render_pdf(doc["name"])
        except (SourceError, subprocess.CalledProcessError) as e:
            print(f"build-cv: PDF render failed: {e}", file=sys.stderr)
            return 1
        size = os.path.getsize(PDF_OUT) / 1024
        print(f"{os.path.basename(PDF_OUT)}: {pages} page(s), {size:.0f} KB")
        if not 1 <= pages <= 2:
            print("build-cv: expected a one- or two-page CV. "
                  "Check the print layout in cv-print.template.html.",
                  file=sys.stderr)
            return 1
        # Both pages embed the PDF's ?v=; rebuild so they agree.
        render(PAGE_TPL, page_body(doc), PAGE_OUT)
        render(RU_PAGE_TPL, page_body(ru, "ru"), RU_PAGE_OUT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
