"""Verify Desk's installed document reader with three generated résumé files."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile


def pdf_with_text(text):
    content=f"BT /F1 12 Tf 20 80 Td ({text}) Tj ET".encode("ascii")
    objects=[
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length "+str(len(content)).encode()+b" >>\nstream\n"+content+b"\nendstream",
    ]
    data=bytearray(b"%PDF-1.4\n")
    offsets=[0]
    for n,obj in enumerate(objects,1):
        offsets.append(len(data))
        data.extend(f"{n} 0 obj\n".encode()+obj+b"\nendobj\n")
    xref=len(data)
    data.extend(b"xref\n0 6\n0000000000 65535 f \n")
    for off in offsets[1:]:
        data.extend(f"{off:010d} 00000 n \n".encode())
    data.extend(f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return data


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("resources",type=Path)
    r=parser.parse_args().resources.resolve()
    with tempfile.TemporaryDirectory() as temp:
        folder=Path(temp)
        (folder/"resume.pdf").write_bytes(pdf_with_text("Amber camera pipeline"))
        (folder/"resume.txt").write_text("相機管線 Amber",encoding="utf-8-sig")
        with ZipFile(folder/"resume.docx","w") as z:
            z.writestr("word/document.xml",'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>履歷 Amber</w:t></w:r></w:p></w:body></w:document>')
        for file in sorted(folder.iterdir()):
            stdout=subprocess.check_output([r/"python/python.exe","-B",r/"audio/worker.py","document","--path",file],encoding="utf-8",timeout=20)
            assert "Amber" in json.loads(stdout)["text"],file.suffix
            print(file.suffix,"OK")


if __name__=="__main__":
    main()
