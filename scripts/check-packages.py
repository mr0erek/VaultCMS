"""Exercise both release formats using a disposable copy of the demo sources."""
from pathlib import Path
from shutil import copy2, copytree
from subprocess import run
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


def check():
    with TemporaryDirectory() as directory:
        stage = Path(directory)
        for name in ("scripts", "template", "studio", "dist", "vault"):
            # Never copy the local Obsidian profile or private directories into the test.
            copytree(ROOT / name, stage / name, symlinks=True,
                     ignore=lambda _, names: [n for n in names if n.startswith(".") or n == "_private"])
        for name in ("README.md", "RELEASE.md", "LICENSE", "NOTICE.md", "package.json",
                     ".gitignore", "STUDIO.md", "wrangler.toml"):
            copy2(ROOT / name, stage / name)
        marker = b"LOCAL_PROFILE_DO_NOT_SHIP"
        for name in ("vault/.obsidian/app.json", "vault/.obsidian/plugins/vault-cms/data.json",
                     "vault/_private/secret.md", "vault/.env"):
            target = stage / name
            target.parent.mkdir(exist_ok=True, parents=True)
            target.write_bytes(marker)
        run(["node", "scripts/assemble-studio.mjs"], cwd=stage, check=True)
        run(["node", "scripts/assemble-studio.mjs", "--check"], cwd=stage, check=True)
        run([sys.executable, "scripts/package-template.py", "demo.zip",
             "--plugin", "plugin.zip"], cwd=stage, check=True)
        with ZipFile(stage / "demo.zip") as demo, ZipFile(stage / "plugin.zip") as plugin:
            for archive in (demo, plugin):
                for name in archive.namelist():
                    if marker in archive.read(name) or "/apps/" in name or "/_private/" in name:
                        raise ValueError(f"Local data in release: {name}")
            profile = "obsidian-vault-template/vault/.obsidian/"
            for name in ("app.json", "plugins/vault-cms/data.json"):
                if demo.read(profile + name) != (stage / "template/obsidian" / name).read_bytes():
                    raise ValueError(f"Wrong release profile: {name}")
            for name in ("main.js", "manifest.json", "styles.css", "engine/dist/index.html"):
                entry = "vault-site-settings/" + name
                if plugin.read(entry) != demo.read(profile + "plugins/" + entry):
                    raise ValueError(f"Studio releases differ: {name}")
        print("Both desktop packages use the clean template and matching Studio files.")


if __name__ == "__main__":
    check()
