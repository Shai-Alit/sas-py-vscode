# Manual tests 14.29 and 14.30: a run that changes what SAS Libraries shows.
import pandas as pd

SAS.submit("libname p14d (work);")
SAS.df2sd(pd.DataFrame({"n": [1, 2, 3]}), "from_run_file", libref="work")
