# Manual test 14.6: one of each kind of value the Variables view shows.
import json
import time

import numpy as np
import pandas as pd

answer = 41
ratio = 0.25
flag = True
nothing = None
greeting = "héllo & 100% \"quoted\"; " * 20
numbers = list(range(5_000_000))
pair = (1,)
settings = {"name": "demo", "sizes": [1, 2, 3], "nested": {"deep": {"deeper": 1}}}
tags = {"a", "b"}
array = np.zeros((2000, 500))
frame = pd.DataFrame({"a": range(1000), "b": 1.5, "c": "x"})
series = frame["b"]
huge = 10**5000


class Slow:
    """Its repr takes three seconds: the view must never call it."""

    def __repr__(self):
        time.sleep(3)
        return "slow"


slow = Slow()


def helper():
    return json.dumps(settings)
