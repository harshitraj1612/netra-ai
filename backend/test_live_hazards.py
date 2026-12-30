import unittest
from live_hazards import normalize_events,LOCKS,detect
class LiveHazards(unittest.TestCase):
    def test_coordinates_and_classes(self):
        b=normalize_events([{"type":"pothole","confidence":.83,"box":[10,20,90,60]},{"type":"road crack","confidence":.72,"box":[0,0,100,100]},{"type":"possible waterlogging","confidence":.9,"box":[50,50,100,100]}],100,100)
        self.assertEqual([x["label"] for x in b],["pothole","road crack","possible waterlogging"])
        self.assertEqual(b[0]["box"],[.1,.2,.9,.6])
        self.assertIsNone(b[0]["trackId"])
    def test_busy_drops(self):
        with LOCKS["road"]:
            self.assertEqual(detect("road","Road",b"unused",.3),{"type":"busy"})
    def test_invalid(self):
        self.assertEqual(normalize_events([{"type":"pothole","confidence":float("nan"),"box":[0,0,50,50]}],100,100),[])
