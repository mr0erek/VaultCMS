"""Build and package a portable Obsidian publishing site."""
from argparse import ArgumentParser
from pathlib import Path
from shutil import copy2, copytree, ignore_patterns
from subprocess import run
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
AUTHORING_PLUGINS = {"vault-cms", "astro-composer", "obsidian-git", "home-base"}
PLUGIN_FILES = {"LICENSE", "data.json", "manifest.json", "main.js", "styles.css", "obsidian_askpass.sh"}


def vault_config(target):
    source = ROOT / "vault/.obsidian"
    target.mkdir(parents=True)
    for file in ("app.json", "community-plugins.json", "core-plugins.json", "hotkeys.json", "templates.json",
                 "VAULT-CMS-LICENSE", "VAULT-CMS-SOURCE.md"):
        copy2(source / file, target / file)
    for plugin in AUTHORING_PLUGINS:
        folder = target / "plugins" / plugin
        folder.mkdir(parents=True)
        for file in (source / "plugins" / plugin).iterdir():
            if file.is_file() and not file.is_symlink() and file.name in PLUGIN_FILES:
                copy2(file, folder / file.name)


def copy_content(source, target):
    for file in source.rglob("*"):
        if file.is_symlink() or not file.is_file():
            continue
        relative = file.relative_to(source)
        if any(part.startswith((".", "_")) for part in relative.parts) and relative.as_posix() != "_Site.md":
            continue
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        copy2(file, destination)


def package(destination):
    with TemporaryDirectory() as temporary:
        stage = Path(temporary)
        copytree(ROOT / "dist", stage / "dist", ignore=ignore_patterns(
            "published", "vault-content.json", "site-config.json", "appearance-default.css",
            "legacy-namespace.js", "test-sizes.html"), symlinks=True)
        # Never distribute a previous owner's browser migration prefix.
        (stage / "dist/legacy-namespace.js").write_text(
            "// Read-only migration prefix for pre-template browser data and backups.\n"
            "export const legacyNamespace='obsidian-reader';\n", encoding="utf-8")
        for file in ("README.md", "LICENSE", "NOTICE.md", "package.json", ".gitignore"):
            copy2(ROOT / file, stage / file)
        (stage / "scripts").mkdir()
        for file in ("build-vault.mjs", "canvas-walkthrough.mjs", "graph-lessons.mjs", "vault-review.mjs", "review-candidate.mjs",
                     "approve-vault.mjs", "package-template.py", "serve.py", "verify-vault.mjs", "verify-local.py"):
            copy2(ROOT / "scripts" / file, stage / "scripts" / file)
        vault = stage / "vault"
        vault_config(vault / ".obsidian")
        copy_content(ROOT / "vault", vault)
        copy2(ROOT / "vault/_GUIDE.md", vault / "_GUIDE.md")
        for name in ("_bases", "_templates"):
            copytree(ROOT / "vault" / name, vault / name, ignore=ignore_patterns(".*"), symlinks=True)
        run(["node", str(stage / "scripts/build-vault.mjs")], cwd=stage, check=True)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with ZipFile(destination, "w", ZIP_DEFLATED) as archive:
            for file in sorted(stage.rglob("*")):
                if file.is_file() and not file.is_symlink():
                    archive.write(file, "obsidian-vault-template/" + file.relative_to(stage).as_posix())
    print(destination)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    package(args.output.resolve())
