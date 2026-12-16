"""Opt-in extensions that leave the released, fingerprinted environment untouched.

* :mod:`ghostline.stealth.fastobs` builds the released observations faster.
* :mod:`ghostline.stealth.rules` is the stealth ruleset (``StealthSimulation``).
* :mod:`ghostline.stealth.env` registers ``GhostlineFast-v1`` and
  ``GhostlineStealth-v0``.
* :mod:`ghostline.stealth.bots` holds scripted reference policies, including the
  security-blind "rush" exploit that the stealth rules are measured against.
"""

from ghostline.stealth.facility import LAYOUTS, FacilityLevelGenerator
from ghostline.stealth.rules import RULE_PRESETS, RulesSpec, StealthSimulation

__all__ = ["FacilityLevelGenerator", "LAYOUTS", "RULE_PRESETS", "RulesSpec", "StealthSimulation"]
