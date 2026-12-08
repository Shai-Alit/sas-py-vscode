# Manual test 14.32: a swat SASDataFrame, the frame a CAS action answers
# with, built here without a CAS connection. Its class is the same one
# `conn.fedsql.execDirect(...)["Result Set"]` returns (Finding 12.7, phase-12.md).
import pandas as pd
from swat.dataframe import SASDataFrame

sdf = SASDataFrame(
    {
        "month": pd.date_range("2024-01-01", periods=300, freq="D"),
        "net_sales": [float(n) * 1.5 for n in range(300)],
        "region": ["east", "west", "north"] * 100,
    },
    name="SALES",
    label="Net sales",
)
plain = pd.DataFrame(sdf)
