# Archived high-tier LOS candidate selection

Recorded before scoring the adapted policy on pre-randomization maps. The
archived source and sensor contract fingerprint is `bc10ee4a9f1137cdc435bb803627878fc36a44b707148e48e27751664c1ee4c2`.

- Initial weights and comparison: published frozen PyTorch checkpoint, with
  both policies receiving identical LOS observations and identical matched maps.
- Primary endpoint: successful extraction. Secondary: clean extraction, i.e.
  successful with zero detections and zero damage. Trace, damage and speed
  are descriptive, never sufficient by themselves to select an update.
- Selection set: six reserved validation offsets 600–605 per tier 5 and 6,
  disjoint from all pilot validation and training. To consider confirmation,
  require no new extraction failures, no negative clean-extraction discordance
  in either tier, and at least two net additional clean extractions in the
  12 matched runs. If the threshold is missed, retain frozen transfer as the
  research baseline and do not open confirmation.
- A passing screen is not deployment evidence. Only that selected model
  would be evaluated once against the baseline on previously untouched
  confirmation seeds. The final-test reservation is not exposed.
