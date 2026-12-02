# Manual test 14.9: more variables than the list's size limit holds.
for index in range(600):
    globals()[f"value_{index:03d}"] = "x" * 80
