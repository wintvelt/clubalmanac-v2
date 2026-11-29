# Testfoto's gezichtsherkenning (WP43)

Drie foto's uit het publieke domein, voor `test_recognize.py` (spec §A12). Geen foto's van leden.

| Bestand | Bron (Wikimedia Commons) | Licentie |
|---|---|---|
| `obama.jpg` | [President Barack Obama.jpg](https://commons.wikimedia.org/wiki/File:President_Barack_Obama.jpg), Official White House Photo, Pete Souza | publiek domein (werk van de Amerikaanse federale overheid) |
| `biden.jpg` | [Joe Biden presidential portrait.jpg](https://commons.wikimedia.org/wiki/File:Joe_Biden_presidential_portrait.jpg), Adam Schultz | publiek domein (idem) |
| `duo.jpg` | [Official portrait of President Obama and Vice President Biden 2012.jpg](https://commons.wikimedia.org/wiki/File:Official_portrait_of_President_Obama_and_Vice_President_Biden_2012.jpg), Official White House Photo, Chuck Kennedy | publiek domein (idem) |

Verkleind tot een langste zijde van 640 pixels (OpenCV, `INTER_AREA`, JPEG-kwaliteit 85), zonder metadata. Gemeten door A op 2026-11-26 met YuNet 2023mar + SFace 2021dec (cosinus): `obama`–`duo` links 0,835, `biden`–`duo` rechts 0,604, `obama`–`biden` 0,134, de twee gezichten in `duo` onderling 0,089.
