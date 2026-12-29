import copy
import hashlib
from pathlib import Path
import subprocess
import sys
import unittest

import yaml

import render


# Reserved domain, process-local fixtures only. Never write the output to disk.
IMAGES = {app: f"synthetic.invalid/{render.SOURCES[app]}@sha256:{hashlib.sha256(app.encode()).hexdigest()}"
          for app in ("website", "cms")}


class PrivateQA(unittest.TestCase):
    def test_synthetic_requires_explicit_fixture_mode(self):
        with self.assertRaisesRegex(ValueError, "synthetic"):
            render.build(IMAGES)

    def test_drift_refused_before_output(self):
        docs = list(yaml.safe_load_all(render.build(IMAGES, synthetic=True)))
        changes = [
            ("Service", "website", ("spec", "type"), "LoadBalancer"),
            ("Service", "cms", ("spec", "externalIPs"), ["192.0.2.1"]),
            ("ConfigMap", "website-config", ("data", "CRM_MODE"), "twenty-outbox"),
            ("NetworkPolicy", "cms", ("spec", "ingress"), [{}]),
            ("Deployment", "cms", ("metadata", "namespace"), "default"),
            ("Deployment", "cms", ("spec", "template", "spec", "hostNetwork"), True),
            ("Deployment", "website", ("spec", "template", "spec", "containers", 0, "image"), "web:local"),
        ]
        for kind, name, path, value in changes:
            with self.subTest(name=name, path=path):
                altered = copy.deepcopy(docs)
                target, = [o for o in altered if o["kind"] == kind and o["metadata"]["name"] == name]
                for key in path[:-1]:
                    target = target[key]
                target[path[-1]] = value
                with self.assertRaises(ValueError):
                    render.validate(yaml.safe_dump_all(altered), IMAGES)
        for extra in (docs[:1], [{"kind": "Secret"}], [{"kind": "Ingress"}]):
            with self.assertRaises(ValueError):
                render.validate(yaml.safe_dump_all(docs + extra), IMAGES)

    def test_cli_refuses_missing_and_unapproved_images(self):
        script = Path(__file__).with_name("render.py")
        for args in ([], ["--approved-website", IMAGES["website"]],
                     ["--approved-website", IMAGES["website"], "--approved-cms", IMAGES["cms"]],
                     ["--approved-website", "reallyenglish-web:latest", "--approved-cms", "reallyenglish-cms:local"]):
            result = subprocess.run([sys.executable, str(script), *args], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b"")

    def test_image_contract(self):
        for image in ("web:local", "image@sha256:abc", "web:latest@sha256:" + "1" * 64,
                      IMAGES["website"] + "\n", IMAGES["website"].replace("@", ":tag@"),
                      IMAGES["website"][:-64] + "0" * 64, IMAGES["website"][:-1]):
            with self.assertRaisesRegex(ValueError, "digest"):
                render.build({**IMAGES, "website": image}, synthetic=True)
        with self.assertRaisesRegex(ValueError, "distinct"):
            render.build({**IMAGES, "cms": IMAGES["website"]})

    def test_network_allowlist(self):
        docs = list(yaml.safe_load_all(render.build(IMAGES, synthetic=True)))
        policies = {o["metadata"]["name"]: o["spec"] for o in docs if o["kind"] == "NetworkPolicy"}
        self.assertEqual(set(policies), {"website", "cms"})

        def peer(name):
            return {"podSelector": {"matchLabels": {"app.kubernetes.io/name": name}}}

        dns = {"to": [{"namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "kube-system"}},
                       "podSelector": {"matchLabels": {"k8s-app": "kube-dns"}}}],
               "ports": [{"protocol": p, "port": 53} for p in ("UDP", "TCP")]}
        http = [{"protocol": "TCP", "port": 1337}]
        self.assertEqual(policies["website"], {
            **peer("website"), "policyTypes": ["Ingress", "Egress"], "ingress": [],
            "egress": [dns, {"to": [peer("cms")], "ports": http}],
        })
        self.assertEqual(policies["cms"], {
            **peer("cms"), "policyTypes": ["Ingress", "Egress"],
            "ingress": [{"from": [peer("website")], "ports": http}],
            "egress": [dns, {"to": [peer("cms-db")], "ports": [{"protocol": "TCP", "port": 5432}]}],
        })

    def test_published_only(self):
        docs = list(yaml.safe_load_all(render.build(IMAGES, synthetic=True)))
        config, = [o["data"] for o in docs if o["kind"] == "ConfigMap"]
        self.assertEqual(config, {
            "CRM_MODE": "demo", "CMS_CONTENT_MODE": "published", "RE_CMS_SHELL": "1",
            "CMS_API_URL": "http://cms:1337", "PUBLIC_SITE_ORIGINS": "http://localhost:4321",
            "BRAND_HOST_MAP": '{"localhost":"reallyenglish"}',
        })
        pods = {o["metadata"]["name"]: o["spec"]["template"]["spec"]
                for o in docs if o["kind"] == "Deployment"}
        for app, pod in pods.items():
            c, = pod["containers"]
            env = {e["name"]: e for e in c["env"]}
            self.assertEqual(env["CMS_READ_TOKEN"]["valueFrom"]["secretKeyRef"],
                             {"name": "qa-cms-reader", "key": "CMS_READ_TOKEN"})
            self.assertNotIn("SEED_PUBLIC_CONTENT", env)
            self.assertNotIn("CMS_VERIFY_HOOK", env)
            if app == "website":
                self.assertEqual(c["envFrom"], [{"configMapRef": {"name": "website-config"}}])
                self.assertEqual(set(env), {"HOST", "PORT", "NODE_ENV", "CMS_READ_TOKEN"})
            else:
                self.assertNotIn("envFrom", c)
                self.assertEqual(env["DATABASE_CLIENT"]["value"], "postgres")
                self.assertNotIn("DATABASE_FILENAME", env)
                self.assertEqual(env["DATABASE_HOST"]["value"], "cms-db")
                self.assertEqual(env["DATABASE_SSL"]["value"], "true")
                self.assertEqual(pod["volumes"], [{"name": "uploads", "persistentVolumeClaim":
                                                   {"claimName": "qa-cms-uploads"}}])
                self.assertEqual(c["volumeMounts"], [{"mountPath": "/app/public/uploads", "name": "uploads"}])
                for key in ("APP_KEYS", "ADMIN_JWT_SECRET", "API_TOKEN_SALT", "TRANSFER_TOKEN_SALT",
                            "ENCRYPTION_KEY", "JWT_SECRET", "DATABASE_USERNAME", "DATABASE_PASSWORD", "DATABASE_SSL_CA"):
                    self.assertEqual(env[key]["valueFrom"]["secretKeyRef"],
                                     {"name": "qa-cms-runtime", "key": key})

    def test_private_render(self):
        docs = list(yaml.safe_load_all(render.build(IMAGES, synthetic=True)))
        objects = {(o["kind"], o["metadata"]["name"]): o for o in docs}
        self.assertEqual(len(objects), len(docs))
        ns = "reallyenglish-qa"
        self.assertIn(("Namespace", ns), objects)
        for (kind, name), obj in objects.items():
            if kind != "Namespace":
                self.assertEqual(obj["metadata"]["namespace"], ns)
            self.assertIn(kind, {"Namespace", "ConfigMap", "Deployment", "Service", "NetworkPolicy"})
        for app, image in IMAGES.items():
            svc = objects["Service", app]["spec"]
            self.assertEqual(svc["type"], "ClusterIP")
            self.assertNotIn("externalIPs", svc)
            template = objects["Deployment", app]["spec"]["template"]
            self.assertLessEqual(svc["selector"].items(), template["metadata"]["labels"].items())
            pod = template["spec"]
            self.assertIs(pod["automountServiceAccountToken"], False)
            container, = pod["containers"]
            self.assertEqual(container["image"], image)
            self.assertEqual(container["imagePullPolicy"], "IfNotPresent")
            self.assertTrue(pod["securityContext"]["runAsNonRoot"])
            self.assertFalse(container["securityContext"]["allowPrivilegeEscalation"])
            self.assertIn("readinessProbe", container)
            self.assertIn("livenessProbe", container)


if __name__ == "__main__":
    unittest.main()
