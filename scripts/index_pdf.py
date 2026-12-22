#!/usr/bin/env python3
"""Create clickable word coordinates for the supplied PDF using Poppler."""
import argparse
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import unicodedata

class WordsParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.pages = []
        self.word = None
        self.attributes = None
        self.width = 0.0
        self.height = 0.0
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == 'page':
            self.width, self.height = float(values['width']), float(values['height'])
            self.pages.append([])
        elif tag == 'word':
            self.word, self.attributes = [], values
    def handle_data(self, data):
        if self.word is not None:
            self.word.append(data)
    def handle_endtag(self, tag):
        if tag != 'word' or self.word is None or self.attributes is None:
            return
        raw = unicodedata.normalize('NFKC', ''.join(self.word))
        word = re.sub(r'^[^A-Za-z]+|[^A-Za-z]+$', '', raw)
        if word and re.fullmatch(r"[A-Za-z]+(?:[-'’][A-Za-z]+)*", word):
            attrs = self.attributes
            x, y = float(attrs['xmin']), float(attrs['ymin'])
            box = [round(x/self.width*100,3), round(y/self.height*100,3),
                   round((float(attrs['xmax'])-x)/self.width*100,3),
                   round((float(attrs['ymax'])-y)/self.height*100,3), word, raw]
            self.pages[-1].append(box)
        self.word = None
        self.attributes = None

def main():
    parser = argparse.ArgumentParser(description='Create words.json from a text-based PDF')
    parser.add_argument('pdf', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if not args.pdf.is_file():
        parser.error(f'PDF not found: {args.pdf}')
    try:
        result = subprocess.run(['pdftotext', '-bbox', str(args.pdf), '-'], check=True, stdout=subprocess.PIPE)
    except FileNotFoundError:
        parser.error('pdftotext is required (install Poppler)')
    parsed = WordsParser()
    parsed.feed(result.stdout.decode('utf-8', errors='replace'))
    if not parsed.pages or not any(parsed.pages):
        parser.error('No selectable text found in PDF; an image-only PDF requires OCR')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(parsed.pages, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'Indexed {len(parsed.pages)} pages to {args.output}')

if __name__ == '__main__':
    main()
