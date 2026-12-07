# Manual test 14.29: removes what libs_demo.py made.
SAS.submit("libname p14d clear; proc delete data=work.from_run_file; run;")
