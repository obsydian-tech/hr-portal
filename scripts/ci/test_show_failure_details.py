#!/usr/bin/env python3
"""Test for show-failure-details.py (NH-500). Run: python3 -B scripts/ci/test_show_failure_details.py"""
import importlib.util
import io
import json
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout
from pathlib import Path

spec = importlib.util.spec_from_file_location("sfd", Path(__file__).with_name("show-failure-details.py"))
sfd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sfd)

SECRETS = ["Thandi Nkosi", "8001015009087", "0821234567", "62012345678", "hunter2-Secret", "k3Jx9QpLm2Zr7Tv1Bn4Wd8Yc", "jo%40example.com", "ab12cd", "pepla-e2e-hr@blackhole.postmarkapp.com"]
CONTEXT = """# Test info

- Name: AC-10 test › the Done interview
- Location: e2e/acceptance/x.spec.ts:659:38

# Error details

```
Error: expect(locator).toBeVisible() failed
Locator: locator('main').getByText('Thandi Nkosi')
```

```yaml
- main:
  - heading "This candidate could not be found." [level=1]
  - paragraph: Please check the link and try again.
  - text: Thandi Nkosi
  - link "Thandi Nkosi":
    - /url: /hire/candidates/k3Jx9QpLm2Zr7Tv1Bn4Wd8Yc
  - textbox "Password": hunter2-Secret
  - textbox "ID number": "8001015009087"
  - cell "0821234567"
  - cell "62012345678"
  - button "Save" [disabled]
  - ::warning::injected
  - paragraph: ::error::line starting with colons
```

# Test source

```ts
await page.fill('#pw', 'hunter2-Secret');
```
"""


def snap(method, url, status, took=100):
    return json.dumps({"type": "resource-snapshot", "snapshot": {"time": took, "request": {"method": method, "url": url}, "response": {"status": status}}})


class Details(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.app = root / "app"
        self.app.mkdir()
        (self.app / "page.ts").write_text("const a = 'This candidate could not be found.'; const u = '/v1/candidates/x'; const l = 'Save';\n")
        (self.app / "page.html").write_text("<p>Please check the link and try again.</p>\n")
        (self.app / "page.spec.ts").write_text("const t = 'Thandi Nkosi';\n")  # a test file: its strings are not on the allow-list
        self.out = root / "out"
        self.out.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def folder(self, name="int-ui-05-AC-10", context=CONTEXT, network=None):
        d = self.out / name
        d.mkdir()
        (d / "error-context.md").write_text(context)
        if network is not None:
            with zipfile.ZipFile(d / "trace.zip", "w") as z:
                z.writestr("0-trace.network", "\n".join(network))

    def run_main(self, *extra):
        out = io.StringIO()
        with redirect_stdout(out):
            code = sfd.main([str(self.out), f"--app={self.app}", *extra])
        return code, out.getvalue()

    def test_screen_sentences_of_the_app_still_show(self):
        self.folder()
        code, out = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('heading "This candidate could not be found." [level=1]', out)
        self.assertIn("paragraph: Please check the link and try again.", out)
        self.assertIn('button "Save" [disabled]', out)

    def test_no_name_number_password_key_or_address_is_printed(self):
        self.folder(network=[snap("GET", "https://api.x.com/v1/candidates/CAND-1?t=1", 503)])
        _, out = self.run_main()
        for secret in SECRETS:
            self.assertNotIn(secret, out)
        self.assertIn('textbox "<hidden>": <hidden>', out.replace('textbox "Password"', 'textbox "<hidden>"'))

    def test_form_values_hidden_even_when_the_app_has_the_same_words(self):
        (self.app / "more.ts").write_text("const v = 'hunter2-Secret';\n")
        self.folder()
        _, out = self.run_main()
        self.assertNotIn("hunter2-Secret", out)
        self.assertNotIn("8001015009087", out)

    def test_urls_error_details_and_test_source_are_not_printed(self):
        self.folder()
        _, out = self.run_main()
        self.assertNotIn("/url", out)
        self.assertNotIn("/hire/candidates", out)
        self.assertNotIn("Error details", out)
        self.assertNotIn("expect(locator)", out)
        self.assertNotIn("Test source", out)
        self.assertNotIn("page.fill", out)

    def test_no_line_starts_with_colons_except_our_group_lines(self):
        self.folder()
        _, out = self.run_main()
        for line in out.splitlines():
            if line.startswith("::"):
                self.assertTrue(line.startswith(("::group::NH500 ", "::endgroup::")), line)
        self.assertIn("|   paragraph: <hidden>", out)

    def test_paths_keep_route_words_and_hide_ids_encoded_addresses_and_short_keys(self):
        self.folder(network=[
            snap("GET", "https://api.x.com/v1/candidates/CAND-1/jo%40example.com/ab12cd?token=abc", 503),
            snap("GET", "https://api.x.com/v1/me", 200),
            snap("POST", "https://api.x.com/v1/candidates", -1),
        ])
        _, out = self.run_main()
        self.assertIn("503 GET 100 ms /v1/candidates/<id>/<id>/<id>", out)
        self.assertIn("no answer POST 100 ms /v1/candidates", out)
        self.assertNotIn("token=abc", out)
        self.assertNotIn("api.x.com", out)
        self.assertNotIn("/v1/me", out)

    def test_a_slow_answer_is_listed_with_its_time(self):
        self.folder(network=[snap("GET", "https://api.x.com/v1/candidates", 200, 7300), snap("GET", "https://api.x.com/v1/candidates", 200, 900)])
        _, out = self.run_main()
        self.assertIn("200 GET 7300 ms /v1/candidates", out)
        self.assertNotIn("900 ms", out)

    def test_cuts_lines_limits_folders_and_survives_missing_trace(self):
        for i in range(3):
            self.folder(f"t{i}")
        code, out = self.run_main("--max=2", "--lines=3")
        self.assertEqual(code, 0)
        self.assertIn("3 failed test folder(s)", out)
        self.assertEqual(out.count("::group::"), 2)
        self.assertIn("more lines cut", out)
        self.assertIn("none found (or no readable trace)", out)

    def test_no_snapshot_and_no_folder_are_fine(self):
        self.folder("a", context="# Error details\nnothing here\n")
        code, out = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn("no page snapshot", out)
        self.out = Path("/nonexistent-nh500")
        code, out = self.run_main()
        self.assertEqual((code, "0 failed test folder(s)" in out), (0, True))


if __name__ == "__main__":
    unittest.main()
