"""Prevent map edits from silently reusing old Ghostline Ops evidence."""
from __future__ import annotations

import ast
import json
from pathlib import Path
import shutil

import pytest

from ghostline import ops_env
from ghostline.onnx_contract import ENVIRONMENT_FINGERPRINT_FILES, environment_fingerprint

CLASSIC_REFERENCE = "521c449a8bd9a540977a918f5b094dd3aeff44cc579a55f75e22a74bab20e129"
ARCHIVED_OPS = "bc10ee4a9f1137cdc435bb803627878fc36a44b707148e48e27751664c1ee4c2"
PACKAGE = Path(ops_env.__file__).resolve().parent
OPS_ARCHIVE = (
    "frozen-transfer-validation.json",
    "los-extended-training.json",
    "los-extended-validation.json",
    "los-pilot-onnx-parity.json",
    "los-pilot-validation.json",
    "observation-profile.json",
)


def test_source_dependencies_are_fingerprinted():
    known = set(ENVIRONMENT_FINGERPRINT_FILES) | set(ops_env.OPS_EXTRA_SOURCE)
    # This helper reads the manifest; importing it doesn't add game mechanics.
    known.add("onnx_contract.py")
    missing = set()
    for name in ops_env.OPS_EXTRA_SOURCE:
        if not name.endswith(".py"):
            continue
        tree = ast.parse((PACKAGE / name).read_bytes())
        for node in ast.walk(tree):
            imports = []
            if isinstance(node, ast.Import):
                imports = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                if node.level == 1:
                    imports = [f"ghostline.{node.module}"] if node.module else [
                        f"ghostline.{alias.name}" for alias in node.names
                    ]
                elif node.module == "ghostline":
                    imports = [f"ghostline.{alias.name}" for alias in node.names]
                elif node.module:
                    imports = [node.module]
            for module in imports:
                if module.startswith("ghostline."):
                    imported = module.removeprefix("ghostline.").replace(".", "/") + ".py"
                    if imported not in known:
                        missing.add((name, imported))
    assert not missing, f"Add new runtime helpers to the Ops fingerprint: {sorted(missing)}"


def test_new_map_inputs_invalidate_ops_but_not_classic(tmp_path):
    sources = (*ENVIRONMENT_FINGERPRINT_FILES, *ops_env.OPS_EXTRA_SOURCE)
    for name in sources:
        destination = tmp_path / name
        destination.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(PACKAGE / name, destination)
    classic = environment_fingerprint(tmp_path)
    actual = ops_env.ops_environment_fingerprint(tmp_path)
    assert classic == CLASSIC_REFERENCE
    assert actual != ARCHIVED_OPS
    assert actual == ops_env.ops_environment_fingerprint()

    for name in ops_env.OPS_EXTRA_SOURCE:
        path = tmp_path / name
        original = path.read_bytes()
        path.write_bytes(original + b"\n# change to one runtime input\n")
        assert ops_env.ops_environment_fingerprint(tmp_path) != actual, name
        assert environment_fingerprint(tmp_path) == classic, name
        path.write_bytes(original)

    first = tmp_path / ops_env.OPS_EXTRA_SOURCE[0]
    first.write_bytes(first.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
    assert ops_env.ops_environment_fingerprint(tmp_path) == actual


def test_archived_los_benchmarks_preserve_original_contract():
    archive = PACKAGE.parents[1] / "benchmarks" / "ops"
    current = ops_env.ops_environment_fingerprint()
    for name in OPS_ARCHIVE:
        report = json.loads((archive / name).read_text(encoding="utf-8"))
        assert report["ops_fingerprint"] == ARCHIVED_OPS
        assert report["ops_fingerprint"] != current


def test_old_ops_checkpoint_is_rejected_before_loading_weights(tmp_path):
    torch = pytest.importorskip("torch")
    from ghostline.ops_policy import load_ops_policy

    checkpoint = tmp_path / "old-map.pt"
    torch.save({
        "observation_contract": ops_env.OPS_ENVIRONMENT_ID,
        "environment_fingerprint": ARCHIVED_OPS,
        "recurrent": True,
        "recurrent_size": 384,
        "model": {},
    }, checkpoint)
    with pytest.raises(ValueError, match="exact current Ghostline Ops contract"):
        load_ops_policy(checkpoint)
