import unittest
from hazard_screening import select_events, ROAD_PROMPTS, DRIVER_PROMPTS
class HazardTests(unittest.TestCase):
    def test_no_guesses(self):
        self.assertEqual(select_events(["water","drain","barrier"],[.99]*3,[[0,0,20,20]]*3,ROAD_PROMPTS,100,100),[])
    def test_candidates_and_coordinates(self):
        r=select_events(["flooded road","flooded road","open roadside drain","water buffalo","cow"],[.9,.8,.9,.8,.1],
                        [[-5,0,30,40],[-5,0,30,40],[50,30,120,80],[10,10,30,30],[0,0,20,20]],ROAD_PROMPTS,100,100)
        self.assertEqual({x["type"] for x in r},{"possible waterlogging","possible open drain","possible cattle"})
        self.assertEqual(len(r),3)
        self.assertTrue(all(x["severity"]=="Review" for x in r))
        self.assertTrue(all(0<=v<100 for x in r for v in x["box"]))
    def test_garbage_candidates_and_deduplication(self):
        labels=["pile of roadside garbage","heap of discarded waste","scattered litter on road","garbage bin","road","overflowing garbage on roadside"]
        scores=[.91,.82,.77,.99,.99,.12]
        boxes=[[10,10,40,40],[10,10,40,40],[60,60,90,90],[0,0,20,20],[0,0,99,99],[40,40,50,50]]
        out=select_events(labels,scores,boxes,ROAD_PROMPTS,100,100)
        self.assertEqual(len(out),2)
        self.assertTrue(all(x["type"]=="possible garbage" and x["severity"]=="Review" for x in out))
        self.assertEqual(select_events(labels,scores,boxes,DRIVER_PROMPTS,100,100),[])
    def test_phone_presence_not_use(self):
        self.assertEqual(select_events(["mobile phone"],[.99],[[0,0,20,20]],DRIVER_PROMPTS,100,100),[])
