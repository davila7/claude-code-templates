#!/usr/bin/env python3
"""Self-check for the cto-advisor team scaling calculator: the documented command and the salary bands."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys

script = Path(__file__).resolve().parents[3] / 'components/skills/business-marketing/cto-advisor/scripts/team_scaling_calculator.py'

# The command SKILL.md documents runs to the end and prints the budget.
run = subprocess.run([sys.executable, str(script)], capture_output=True, encoding='utf-8', env={**os.environ, 'PYTHONIOENCODING': 'utf-8'})
assert run.returncode == 0, run.stderr
assert 'Budget Projection:' in run.stdout, run.stdout

sys.dont_write_bytecode = True  # keep __pycache__ out of the skill folder
spec = importlib.util.spec_from_file_location('team_scaling_calculator', script)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
calculator = module.TeamScalingCalculator()
plan = {'by_role': {'tech_lead': {'hires_needed': 2}}, 'total_hires_needed': 2}


def salary_cost(location):
    return round(calculator._calculate_budget(plan, location)['annual_salary_cost'])


# Two tech leads at 180,000 in the US, 80% of that in the EU, 60% in APAC; unknown locations use the US band.
assert salary_cost('US') == 360000
assert salary_cost('EU') == 288000
assert salary_cost('APAC') == 216000
assert salary_cost('elsewhere') == 360000

print('PASS: the documented command runs and the US, EU and APAC salary bands are correct.')
