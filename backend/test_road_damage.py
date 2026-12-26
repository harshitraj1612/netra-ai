import unittest
import numpy as np
from road_damage import decode

class Decode(unittest.TestCase):
    def test_blank(self):
        self.assertEqual(decode(np.zeros((1,7,8400)),640,640),[])
    def test_class_and_nms(self):
        r=np.zeros((1,7,8400),dtype=np.float32)
        r[0,:,0]=[320,320,100,100,.9,.1,.1]
        r[0,:,1]=[320,320,100,100,.8,.1,.1]
        r[0,:,2]=[100,100,30,30,.1,.1,.99] # manhole must not be reported
        r[0,:,3]=[100,100,30,30,.1,.8,.1]
        a=decode(r,320,320)
        self.assertEqual([x["type"] for x in a],["pothole","road crack"])
        self.assertEqual(a[0]["box"],[135,135,185,185])
    def test_wrong_shape(self):
        with self.assertRaises(ValueError): decode(np.zeros((1,8,100)),640,640)
