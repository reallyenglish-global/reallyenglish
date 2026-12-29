"""Offline Kustomize build; never apply or resolve registry references."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

import yaml

HERE = Path(__file__).resolve().parent
BASE = HERE.parents[1] / "base"
NAMESPACE = "reallyenglish-qa"
SOURCES = {"website": "reallyenglish-web", "cms": "reallyenglish-cms"}


LABEL = r"[a-z0-9]+(?:-[a-z0-9]+)*"
REFERENCE = re.compile(rf"({LABEL}(?:\.{LABEL})+)/(?:[a-z0-9]+(?:[._-][a-z0-9]+)*/)*"
                       r"([a-z0-9-]+)@sha256:([a-f0-9]{64})")


def check_images(images, *, synthetic):
    if images.keys() != SOURCES.keys() or len({v.split("@")[-1] for v in images.values()}) != 2:
        raise ValueError("two distinct image digests required")
    for app, image in images.items():
        match = REFERENCE.fullmatch(image)
        if not match or match[2] != SOURCES[app] or len(set(match[3])) == 1:
            raise ValueError(f"expected registry path and immutable {app} digest")
        if synthetic:
            if match[1] != "synthetic.invalid":
                raise ValueError("fixtures require the reserved synthetic domain")
        elif match[1].endswith((".invalid", ".example", ".test", ".localhost", ".local")):
            raise ValueError("synthetic registry is not an approved image source")


# Fingerprint of the complete reviewed resource set, not an image digest.
REVIEWED_SHAPE = "eafaa329e5a1909a0be1e8aab36d820942e4586aba33ffe26f4015d972575d08"


def shape(output, images):
    docs = list(yaml.safe_load_all(output))
    try:
        docs.sort(key=lambda doc: (doc["kind"], doc["metadata"]["name"]))
        for doc in docs:
            if doc["kind"] == "Deployment":
                name = doc["metadata"]["name"]
                container, = doc["spec"]["template"]["spec"]["containers"]
                if container.pop("image") != images[name]:
                    raise ValueError("image mismatch")
        canonical = json.dumps(docs, sort_keys=True, separators=(",", ":"))
    except (KeyError, TypeError) as exc:
        raise ValueError("unexpected manifest") from exc
    return hashlib.sha256(canonical.encode()).hexdigest()


def validate(output, images):
    if shape(output, images) != REVIEWED_SHAPE:
        raise ValueError("unreviewed QA manifest change")
    return output


def build(images, *, synthetic=False):
    check_images(images, synthetic=synthetic)
    # Stage only named, local manifests. Never load a remote resource, plugin,
    # generator, dotenv file or the local deployment's Secret.
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        config = {
            "apiVersion": "kustomize.config.k8s.io/v1beta1", "kind": "Kustomization",
            "namespace": NAMESPACE, "resources": [], "images": [], "patches": [],
        }
        for name in ("namespace", "configmap", "website-service", "website-deployment",
                     "cms-service", "cms-deployment"):
            path = BASE / f"{name}.yaml"
            (root / path.name).write_bytes(path.read_bytes())
            config["resources"].append(path.name)
        (root / "network.yaml").write_bytes((HERE / "network.yaml").read_bytes())
        config["resources"].append("network.yaml")
        for app, source in SOURCES.items():
            repo, digest = images[app].split("@")
            config["images"].append({"name": source, "newName": repo, "digest": digest})
        for patch in yaml.safe_load_all((HERE / "patches.yaml").read_text()):
            config["patches"].append({"patch": yaml.safe_dump(patch)})
        (root / "kustomization.yaml").write_text(yaml.safe_dump(config))
        result = subprocess.run(
            ["kubectl", "kustomize", str(root)], text=True, check=True, capture_output=True,
            env={"PATH": os.environ["PATH"], "HOME": tmp, "KUBECONFIG": os.devnull},
        )
        return validate(result.stdout, images)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--approved-website", required=True)
    parser.add_argument("--approved-cms", required=True)
    args = parser.parse_args()
    images = {"website": args.approved_website, "cms": args.approved_cms}
    try:
        output = build(images)
    except (ValueError, OSError, subprocess.CalledProcessError, yaml.YAMLError):
        parser.error("private QA render refused; check approved image digests and manifest contract")
    sys.stdout.write(output)


if __name__ == "__main__":
    main()
