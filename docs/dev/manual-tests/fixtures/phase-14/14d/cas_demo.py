# Manual test 14.31: a CAS table only a CAS read can see. Promoted, so the
# CAS tree, which reads CAS on its own connection, sees it.
# No `cas ... terminate`: SAS.submit runs inside PROC PYTHON, and SAS refuses
# to terminate a CAS session until the running procedure completes. The
# session is reused if it exists and ends with the compute session.
SAS.submit(
    "%if not %sysfunc(sessfound(p14dsess)) %then %do; cas p14dsess; %end;"
    " caslib _all_ assign;"
    " data casuser.p14d_cas(promote=yes); x = 1; run;"
)
