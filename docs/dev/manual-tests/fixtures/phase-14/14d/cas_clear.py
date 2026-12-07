# Manual test 14.31: removes what cas_demo.py made. No terminate, for the
# reason cas_demo.py gives.
SAS.submit(
    "%if not %sysfunc(sessfound(p14dsess)) %then %do; cas p14dsess; %end;"
    ' proc casutil incaslib="casuser"; droptable casdata="p14d_cas" quiet; quit;'
)
