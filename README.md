# Green Time Machine

Which changes in greenness survive stricter thresholds? Run `python3 green.py`
and `python3 -m unittest` (Python 3.10+). Each result contains the same
synthetic 10 by 10 grid in row-major order at a different threshold.

`compare` takes two equal lists of aligned `(red, near infrared)` reflectances.
The normalized difference vegetation index is `(NIR - red) / (NIR + red)`.
Missing, cloud-masked (`None`) and zero-sum pixels do not enter the denominator.

A change in this index is not proof of deforestation or carbon impact. Real
comparisons require aligned imagery, seasonal controls and quality masks.
No cell here represents an actual city.
