from pathlib import Path

import pandas as pd
from flask import Flask, jsonify, render_template, request

BASE = Path(__file__).resolve().parent
app = Flask(__name__)

# name used in this code -> accepted CSV headers (case-insensitive)
ALIASES = {
    "Order ID": ["order id"], "Order Date": ["order date"], "Ship Date": ["ship date"],
    "Ship Mode": ["ship mode", "shipping mode"], "Customer ID": ["customer id", "customer name"],
    "Segment": ["segment"], "State": ["state", "state/province"], "Region": ["region"],
    "Category": ["category"], "Product Name": ["product name"], "Sales": ["sales"],
    "Quantity": ["quantity"], "Profit": ["profit"], "Payment Mode": ["payment mode"],
}
FILTERS = {"year": "Year", "region": "Region", "state": "State",
           "category": "Category", "segment": "Segment", "ship_mode": "Ship Mode"}
NUMERIC = ["Sales", "Quantity", "Profit"]
STATES = dict(pair.split(":") for pair in (
    "Alabama:AL,Alaska:AK,Arizona:AZ,Arkansas:AR,California:CA,Colorado:CO,Connecticut:CT,"
    "Delaware:DE,District of Columbia:DC,Florida:FL,Georgia:GA,Hawaii:HI,Idaho:ID,Illinois:IL,"
    "Indiana:IN,Iowa:IA,Kansas:KS,Kentucky:KY,Louisiana:LA,Maine:ME,Maryland:MD,"
    "Massachusetts:MA,Michigan:MI,Minnesota:MN,Mississippi:MS,Missouri:MO,Montana:MT,"
    "Nebraska:NE,Nevada:NV,New Hampshire:NH,New Jersey:NJ,New Mexico:NM,New York:NY,"
    "North Carolina:NC,North Dakota:ND,Ohio:OH,Oklahoma:OK,Oregon:OR,Pennsylvania:PA,"
    "Rhode Island:RI,South Carolina:SC,South Dakota:SD,Tennessee:TN,Texas:TX,Utah:UT,"
    "Vermont:VT,Virginia:VA,Washington:WA,West Virginia:WV,Wisconsin:WI,Wyoming:WY"
).split(","))


def find_csv():
    preferred = BASE / "Sample - Superstore.csv"
    if preferred.exists():
        return preferred
    files = sorted(BASE.glob("*.csv"))
    if not files:
        raise FileNotFoundError(f"No CSV file found. Put 'Sample - Superstore.csv' in {BASE}")
    return files[0]


def load_data():
    path = find_csv()
    try:
        df = pd.read_csv(path, encoding="utf-8-sig")
    except UnicodeDecodeError:  # the Kaggle file is not UTF-8
        df = pd.read_csv(path, encoding="cp1252")

    lookup = {c.strip().lower(): c for c in df.columns}
    rename = {}
    for name, options in ALIASES.items():
        for option in options:
            if option in lookup:
                rename[lookup[option]] = name
                break
    df = df.rename(columns=rename)
    if "Sales" not in df.columns:
        raise ValueError("The CSV has no 'Sales' column.")

    # Row ID is only a serial number, so ignore it when looking for duplicates
    df = df.drop_duplicates(subset=[c for c in df.columns if c != "Row ID"])

    for col in NUMERIC:
        if col in df.columns:
            cleaned = df[col].astype(str).str.replace(r"[$,]", "", regex=True)
            df[col] = pd.to_numeric(cleaned, errors="coerce").fillna(0)
    for col in ["Order Date", "Ship Date"]:
        if col in df.columns:
            df[col] = pd.to_datetime(df[col], format="mixed", errors="coerce")
    for col in ["Ship Mode", "Segment", "State", "Region", "Category",
                "Product Name", "Payment Mode"]:
        if col in df.columns:
            df[col] = df[col].fillna("Unknown").astype(str).str.strip()
    if "Order Date" in df.columns:
        df["Year"] = df["Order Date"].dt.year.astype("Int64")
        df["Month"] = df["Order Date"].dt.month.astype("Int64")
    return df.reset_index(drop=True)


try:
    DATA, LOAD_ERROR = load_data(), None
except Exception as exc:  # shown on the page instead of crashing
    DATA, LOAD_ERROR = None, str(exc)


def apply_filters(df):
    for arg, col in FILTERS.items():
        value = request.args.get(arg, "")
        if value and col in df.columns:
            df = df[(df[col].astype(str) == value).fillna(False).astype(bool)]
    return df


def group_sum(df, col, value="Sales", top=None):
    if col not in df.columns or value not in df.columns:
        return None
    result = df.groupby(col)[value].sum().sort_values(ascending=False)
    if top:
        result = result.head(top)
    return {"labels": [str(i) for i in result.index], "values": result.round(2).tolist()}


def monthly(df, value):
    if "Month" not in df.columns or value not in df.columns:
        return None
    grouped = df.dropna(subset=["Year", "Month"]).groupby(["Year", "Month"])[value].sum()
    return [{"year": int(y), "month": int(m), "value": round(float(v), 2)}
            for (y, m), v in grouped.items()]


def state_map(df):
    data = group_sum(df, "State")
    if data is None:
        return None
    rows = [(n, v) for n, v in zip(data["labels"], data["values"]) if n in STATES]
    if not rows:
        return None
    return {"names": [n for n, _ in rows], "codes": [STATES[n] for n, _ in rows],
            "values": [v for _, v in rows]}


def kpis(df):
    def total(col):
        return round(float(df[col].sum()), 2) if col in df.columns else None

    def unique(col):
        return int(df[col].nunique()) if col in df.columns else None

    return {"sales": total("Sales"), "quantity": total("Quantity"), "profit": total("Profit"),
            "orders": unique("Order ID"), "customers": unique("Customer ID")}


@app.route("/")
def index():
    return render_template("super.html")


@app.route("/api/filters")
def filters():
    if DATA is None:
        return jsonify(error=LOAD_ERROR), 500
    return jsonify({arg: sorted(str(v) for v in DATA[col].dropna().unique())
                    for arg, col in FILTERS.items() if col in DATA.columns})


@app.route("/api/data")
def data():
    if DATA is None:
        return jsonify(error=LOAD_ERROR), 500
    try:
        df = apply_filters(DATA)
        return jsonify(
            rows=len(df), kpis=kpis(df),
            segment=group_sum(df, "Segment"), category=group_sum(df, "Category"),
            region=group_sum(df, "Region"), payment=group_sum(df, "Payment Mode"),
            ship=group_sum(df, "Ship Mode"), products=group_sum(df, "Product Name", top=10),
            states=state_map(df), sales_month=monthly(df, "Sales"),
            profit_month=monthly(df, "Profit"),
        )
    except Exception as exc:
        app.logger.exception("Could not build dashboard data")
        return jsonify(error=str(exc)), 500


if __name__ == "__main__":
    app.run(debug=True)