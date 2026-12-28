"""Prints a whole YAML file as JSON. Usage: yaml_json.py <file.yaml>, or - to read it from standard input."""
import json
import sys

import yaml

raw = sys.stdin.read() if sys.argv[1] == "-" else open(sys.argv[1], encoding="utf-8").read()
print(json.dumps(yaml.safe_load(raw), default=str))
