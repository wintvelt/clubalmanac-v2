"""WP43: de service voor gezichtsherkenning (docs/work-packages/WP43-gezichtsherkenning.md §A12).

Eén run verwerkt wat er openstaat en stopt dan (invariant 2). Alle stand staat
in Convex (invariant 3); de service vergeet alles na een foto en leest nooit
kenmerken uit Convex (A-invariant 1).
"""

#: A2: de naam van het model; gaat mee in elk resultaat.
MODEL = "yunet-2023mar+sface-2021dec"
