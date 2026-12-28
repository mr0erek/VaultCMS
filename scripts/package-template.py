"""Build and package a portable Obsidian publishing site."""
from argparse import ArgumentParser
import json
from pathlib import Path
from shutil import copy2, copytree, ignore_patterns
from subprocess import run
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
AUTHORING_PLUGINS = {"vault-cms", "astro-composer", "obsidian-git", "home-base"}
PLUGIN_FILES = {"LICENSE", "data.json", "manifest.json", "main.js", "styles.css", "obsidian_askpass.sh"}


def vault_config(target):
    source = ROOT / "template/obsidian"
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
    studio = Path("plugins/vault-site-settings")
    (target / studio).mkdir(parents=True)
    for name in ("manifest.json", "styles.css"):
        copy2(source / studio / name, target / studio / name)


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


def add_file(archive, file, name):
    # Keep build timestamps and machine-specific permissions out of release ZIPs.
    entry = ZipInfo(name)
    entry.create_system = 3
    entry.external_attr = (0o100755 if name.endswith(".sh") else 0o100644) << 16
    content = file.read_bytes()
    if name.endswith(".sh"):
        content = content.replace(b"\r\n", b"\n")
    archive.writestr(entry, content, compress_type=ZIP_DEFLATED)


def plugin_zip(destination, plugin):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(destination, "w", ZIP_DEFLATED) as archive:
        add_file(archive, ROOT / "STUDIO.md", "START-HERE.md")
        add_file(archive, ROOT / "RELEASE.md", "RELEASE.md")
        for file in sorted(plugin.rglob("*")):
            if file.is_file() and not file.is_symlink():
                add_file(archive, file, "vault-site-settings/" + file.relative_to(plugin).as_posix())


def package(destination, standalone=None):
    with TemporaryDirectory() as temporary:
        stage = Path(temporary)
        # Only the reader shell belongs in a reusable template.
        for entry in json.loads((ROOT / "studio/reader-files.json").read_text()):
            file = ROOT / "dist" / entry
            target = stage / "dist" / entry
            target.parent.mkdir(parents=True, exist_ok=True)
            copy2(file, target)
        # Never distribute a previous owner's browser migration prefix.
        (stage / "dist/legacy-namespace.js").write_text(
            "// Read-only migration prefix for pre-template browser data and backups.\n"
            "export const legacyNamespace='obsidian-reader';\n", encoding="utf-8")
        for file in ("README.md", "RELEASE.md", "LICENSE", "NOTICE.md", "package.json", ".gitignore", "STUDIO.md", "wrangler.toml"):
            copy2(ROOT / file, stage / file)
        copytree(ROOT / "studio", stage / "studio", ignore=ignore_patterns(".*"))
        (stage / "scripts").mkdir()
        for file in ("build-vault.mjs", "site-builder.mjs", "studio.cjs", "studio.test.mjs", "studio-engine.mjs",
                     "assemble-studio.mjs", "canvas-walkthrough.mjs", "graph-lessons.mjs", "vault-review.mjs", "review-candidate.mjs",
                     "approve-vault.mjs", "package-template.py", "serve.py", "verify-vault.mjs", "verify-local.py"):
            copy2(ROOT / "scripts" / file, stage / "scripts" / file)
        vault = stage / "vault"
        profile = stage / "template/obsidian"
        vault_config(profile)
        copytree(profile, vault / ".obsidian")
        plugin = Path("vault/.obsidian/plugins/vault-site-settings")
        run(["node", "scripts/assemble-studio.mjs"], cwd=stage, check=True)
        if standalone:
            plugin_zip(standalone, stage / plugin)
        copy_content(ROOT / "vault", vault)
        copy2(ROOT / "vault/_GUIDE.md", vault / "_GUIDE.md")
        for name in ("_bases", "_templates"):
            copytree(ROOT / "vault" / name, vault / name, ignore=ignore_patterns(".*"), symlinks=True)
        run(["node", str(stage / "scripts/build-vault.mjs")], cwd=stage, check=True)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with ZipFile(destination, "w", ZIP_DEFLATED) as archive:
            for file in sorted(stage.rglob("*")):
                if file.is_file() and not file.is_symlink():
                    add_file(archive, file, "obsidian-vault-template/" + file.relative_to(stage).as_posix())
    print(destination)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--plugin", type=Path, help="Also export the separate plugin ZIP")
    args = parser.parse_args()
    package(args.output.resolve(), args.plugin.resolve() if args.plugin else None)
