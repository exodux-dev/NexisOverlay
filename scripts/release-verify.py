"""Prints the "Verify the download" section of a release's notes: SHA-256 of the portable zip and
of the exe inside it, with VirusTotal links. Used by build.yml (new releases) and
release-notes.yml (notes edits), so the section is always there and always the same.

    python scripts/release-verify.py NexisOverlay-portable.zip
"""
import hashlib
import sys
import zipfile

EXE = "Nexis Overlay.exe"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main(path: str) -> None:
    with open(path, "rb") as f:
        zip_sha = sha256(f.read())
    with zipfile.ZipFile(path) as z:
        exe_sha = sha256(z.read(EXE))
    vt = "https://www.virustotal.com/gui/file/"
    print(
        f"""
## 🔒 Verify the download

| File | SHA-256 | Scan |
| --- | --- | --- |
| `NexisOverlay-portable.zip` | `{zip_sha}` | [VirusTotal]({vt}{zip_sha}) |
| `{EXE}` (inside the zip) | `{exe_sha}` | [VirusTotal]({vt}{exe_sha}) |

Check the zip on Windows with PowerShell: `Get-FileHash NexisOverlay-portable.zip` (it should print the hash above)."""
    )


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1])
