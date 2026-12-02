from sfdraw import SF
# v2.0 - 02/12/2026 - screens from apps/dashboard/src/routes/routes.tsx at GitHub main e16713c
s = SF("Figure 8 - Screen Flow: Admin Console")
s.composite(230, -110, 1300, 1260, "Signed In")
ini = s.initial(40, 390)
login = s.state(40, 520, "Login")
DW = 230
dash = s.state(400, 520, "Admin Dashboard", note="counts, open exceptions", w=DW, h=1200)
R = 400 + DW/2
rows = [("Users & Roles", -10, None),
        ("Sites", 95, "create site, batch of charge points"),
        ("Charge Point Registry", 200, "serial, catalogue model, site"),
        ("Charge Point Models", 305, "1-2 guns per model, specs, hide, import"),
        ("Charging Sessions", 410, "correct a settled session"),
        ("Card Registry & Free-Vend Tags", 515, None),
        ("Vehicle Models", 620, "catalogue, specs, import"),
        ("Charge Point Network Monitor", 725, "status, faults, uptime, all charge points"),
        ("Billing Exceptions", 830, "refunds, late payments, e-invoice retries"),
        ("Transactions & Revenue", 935, "charged per site, CSV export"),
        ("Policy Templates", 1040, "[Should]")]
kids = {}
for name, y, note in rows:
    kids[name] = s.state(870, y, name, note=note, w=330)
    pt = dict(kind="box", x=R, y=y, w=0.1, h=0.1)
    s.tr(pt, kids[name], "open", off=-9, ldy=-12)
    s.tr(kids[name], pt, "back", off=-9, ldy=24)
site = s.state(1370, 95, "Site Page", note="details, charge points, revenue", w=250)
s.tr(kids["Sites"], site, "select site", off=-10, lpos=0.5, ldy=-14)
s.tr(site, kids["Sites"], "back", off=-10, lpos=0.5, ldy=24)
be = kids["Billing Exceptions"]
ref = s.state(1370, 830, "Refund / Retry", "sheet", note="adjustment invoice issued", w=230)
s.tr(be, ref, "refund / retry [balance covers refund]", off=-10, lpos=0.5, ldy=-14)
s.tr(ref, be, "confirm / cancel", off=-10, lpos=0.5, ldy=24)
s.tr(ini, login, "open console", ldx=-8, anchor="end")
s.tr(login, dash, "log in [valid credentials, admin]", lpos=0.62, ldy=-10)
s.tr(dict(kind="box", x=230, y=60, w=0.1, h=0.1), login, "log out", via=[(100, 60), (100, 495)], lpos=0.2, ldy=-6)
s.legend(1290, 980)
s.save("sf-admin.svg")
