import unittest
from main import parse_gps, manual_gps
from detection import gps_at
class GPS(unittest.TestCase):
    def test_no_invented_location(self):
        self.assertIsNone(gps_at([],0))
        self.assertIsNone(gps_at([[0,26.1,85.2]],6))
    def test_manual_point(self):
        p=manual_gps('26.1','85.2','10')
        self.assertEqual(p,[[10,26.1,85.2]])
        self.assertEqual(gps_at(p,12),{'lat':26.1,'lon':85.2})
        self.assertIsNone(gps_at(p,16))
        self.assertEqual(manual_gps('','','0'),[])
        for args in [('','85','0'),('91','85','0'),('26','181','0'),('26','85','-1'),('nan','85','0')]:
            with self.assertRaises(ValueError): manual_gps(*args)
    def test_csv(self):
        p=parse_gps(b"seconds,lat,lon\n0,26.1,85.2\n10,26.2,85.3","test.csv","")
        self.assertEqual(gps_at(p,9),{"lat":26.2,"lon":85.3})
    def test_invalid(self):
        with self.assertRaises(ValueError):parse_gps(b"seconds,lat,lon\n0,999,85","test.csv","")
    def test_gpx(self):
        g=b'<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg><trkpt lat="26.1" lon="85.2"><time>2026-01-01T00:00:05Z</time></trkpt></trkseg></trk></gpx>'
        with self.assertRaises(ValueError):parse_gps(g,"t.gpx","")
        self.assertEqual(parse_gps(g,"t.gpx","2026-01-01T00:00:00+00:00"),[[5,26.1,85.2]])
if __name__=="__main__":unittest.main()
