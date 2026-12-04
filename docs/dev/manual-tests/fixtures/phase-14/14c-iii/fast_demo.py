# Manual tests 14.21-14.27 (14.28 uses shared_a.ipynb and shared_b.ipynb): values to find, open, copy and summarise.
import datetime
import functools
import time

import numpy as np
import pandas as pd


class Loud:
    """Every method takes ten seconds: the view must never call one."""

    def __repr__(self):
        time.sleep(10)
        return "loud"

    def __str__(self):
        time.sleep(10)
        return "loud"

    def __eq__(self, other):
        time.sleep(10)
        return False

    def __lt__(self, other):
        time.sleep(10)
        return True

    __hash__ = object.__hash__


class Shape:
    pass


def helper(x):
    return x * 2


twice = functools.partial(helper)
loud = Loud()
answer = 41
_scratch = "hidden by Hide _private names"
settings = {
    "name": "demo",
    "sizes": [1, 2, 3],
    "nested": {"deep": {"deeper": [10, 20, (30, 40)]}},
    7: "an int key",
    "object": loud,
}
many = list(range(1500))
people = pd.DataFrame(
    {
        "age": [34, 27, 45, 27],
        "name": ["Ana", "Bo", "Cy", "Di"],
        "joined": pd.to_datetime(["2020-01-05", None, "2019-07-30", "2021-03-12"]),
        "score": [1.5, float("nan"), float("inf"), 2.25],
        "thing": [loud, 1, "text", datetime.date(2024, 1, 2)],
    },
    index=pd.Index(["r1", "r2", "r3", "r4"], name="rid"),
)
big = pd.DataFrame(
    {"n": np.arange(300_000), "half": np.arange(300_000) / 2, "tag": "x"}
)
holder = {"inner": people}
