import unittest

import serve

WELL = "{},Karnataka,10,Bengaluru Urban,166,Anekal,11,-,-,Cauvery,9,Arkavati,232,{},{},{},{}"
DAM = "{},Cauvery,Cauvery,Cauvery,{} 12:12:00,30,{},49.452,{},6"


class Feeds(unittest.TestCase):
    def test_blank_and_distant_well_readings_are_dropped(self):
        wells = serve.read_wells("\n".join([
            WELL.format("10105", 12.8, 77.58, "01-06-2026", 10.0),
            WELL.format("010105", 12.8, 77.58, "01-07-2026", -0.05),
            WELL.format("010900", 14.5, 75.0, "01-06-2026", 5.0),
        ]))
        self.assertEqual(wells, {"010105": (12.8, 77.58, {"2026-06": 10.0})})

    def test_impossible_reservoir_storage_is_dropped(self):
        days = serve.read_krs("\n".join([
            DAM.format("K.R.Sagara Dam", "22-12-2026", 2432.3, 14.95),
            DAM.format("K.R.Sagara Dam", "23-12-2026", 2432.3, 1495),
            DAM.format("Kabini Dam", "24-12-2026", 2270, 12),
        ]))
        self.assertEqual(days, {"2026-12-22": (14.95, 2432.3)})

    def test_silent_monitors_are_skipped(self):
        station = """<Station id="{0}, Bengaluru - KSPCB" lastupdate="31-12-2026 22:00:00" latitude="13" longitude="77.5">
            <Pollutant_Index id="PM2.5" Avg="{1}"/><Pollutant_Index id="NO2" Avg="NA"/>
            <Air_Quality_Index Value="{1}" Predominant_Parameter="PM2.5"/></Station>"""
        found = serve.read_monitors(f'<A><City id="Bengaluru">{station.format("Hebbal", 59)}{station.format("Jigani", "NA")}</City></A>')
        self.assertEqual([(s["name"], s["aqi"], s["parts"]) for s in found], [("Hebbal", 59, {"PM2.5": 59})])


if __name__ == "__main__":
    unittest.main()
