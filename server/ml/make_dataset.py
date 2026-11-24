"""
Builds the labelled dataset for PesaFlex's expense-category model.

Each row is a short text a student would see or type when recording an expense: the
counterparty in an M-Pesa confirmation ("NAIVAS SUPERMARKET KILIMANI"), a merchant read
from a receipt, or a note ("matatu to town", "bundles za wiki"). The rows are SYNTHETIC:
they are generated from phrase lists for each category and varied with branch names, case,
Sheng/Swahili words and typing mistakes. No real student data is used. Corrections that
students make in the app are stored (category_feedback) so a later model can be trained
on real, consented examples.

Every row records the base phrase it came from ("group"), so the evaluation can hold out
whole phrases: the test set contains merchants and wordings the model never saw.

Usage: python3 make_dataset.py   ->   data/categories.csv
"""
import csv
import random
from pathlib import Path

random.seed(2026)

PHRASES = {
    "hostel-rent": [
        "rent paybill", "apartment rent", "hostel accommodation fee", "landlord", "room rent", "monthly rent", "rent arrears", "hostel fees balance", "student residence", "accommodation deposit", "bedsit rent", "single room rent", "rental payment", "hostel management", "estate agent rent", "water and rent", "caretaker", "residence fee", "lodging", "house deposit",
        "hostel rent", "qwetu student residences", "rent for the room", "landlord paybill", "bedsitter rent", "house rent",
        "student hostel fees", "kodi ya nyumba", "caretaker rent", "roommate rent share", "acacia hostels", "room deposit",
        "rent balance", "nyumba rent", "student housing", "hostel b accommodation", "ruaraka apartments rent", "monthly rent payment",
        "hostel booking fee", "keja rent",
    ],
    "fare-matatu": [
        "matatu fare", "bus ticket", "uber", "bolt", "taxi fare", "transport", "sacco fare", "ride to town", "boda", "fare to work", "travel fare", "shuttle", "commute", "bus to kisumu", "easy coach", "modern coast bus", "mash poa", "car hire", "cab", "transport allowance",
        "matatu to town", "fare", "nauli", "uber trip", "bolt ride", "little cab", "bus fare home", "super metro", "boda boda",
        "matatu stage", "embassava sacco", "fare to campus", "transport to class", "taxi", "nauli ya kurudi", "rongai matatu",
        "bodaboda to hostel", "train ticket nairobi", "githurai 45 matatu", "faras bus",
    ],
    "groceries": [
        "supermarket", "groceries", "food shopping", "maize flour", "bread", "milk", "fruits", "vegetables", "kitchen supplies", "rice", "meat butchery", "butchery", "mini mart", "shop items", "unga ngano", "sugar", "fresh produce", "grocery store", "household food", "cereal shop",
        "naivas supermarket", "quickmart", "carrefour", "mama mboga", "sukuma wiki", "unga", "cooking oil", "milk and bread",
        "chandarana foodplus", "greenspoon groceries", "eggs", "sugar and rice", "tomatoes onions", "cleanshelf", "maziwa",
        "vegetables market", "food stuff for the week", "kibandaski shop", "beans and rice", "magunas supermarket",
    ],
    "airtime-bundles": [
        "airtime", "bundles", "data", "internet", "wifi", "safaricom", "airtel", "telkom", "data plan", "sms bundle", "home internet", "mobile data", "bundle purchase", "net bundle", "fibre internet", "router data", "airtime purchase", "top up", "call credit", "social bundles",
        "safaricom airtime", "data bundles", "bundles za wiki", "tunukiwa offer", "airtel bundles", "wifi token", "zuku internet",
        "safaricom home fibre", "faiba data", "credo", "telkom airtime", "monthly data plan", "okoa jahazi", "internet bundle",
        "airtime top up", "unlimited bundles", "daily data", "hotspot wifi", "phone credit", "minutes bundle",
    ],
    "academic-printing": [
        "printing", "photocopy services", "books", "bookshop", "exercise books", "school fees", "tuition", "library", "stationery shop", "printing services", "course fees", "lab fees", "exam registration", "study materials", "cyber cafe printing", "notes copies", "academic journal", "thesis binding", "calculator", "school supplies",
        "printing notes", "photocopy", "library fine", "usiu bookshop", "textbook", "course materials", "lab coat", "binding",
        "exam fees", "stationery", "project printing", "scientific calculator", "past papers", "text book chapter copies",
        "cyber printing", "graduation fee", "assignment printing", "research data", "flash disk", "pens and books",
    ],
    "leisure": [
        "cinema", "movies", "streaming subscription", "music subscription", "games", "concert", "club", "party", "outing", "entertainment", "sports ticket", "playstation games", "tv subscription", "holiday trip", "picnic", "theatre", "museum entry", "park entry", "nightlife", "fun day",
        "movie ticket", "imax", "netflix subscription", "showmax", "spotify premium", "concert ticket", "club entry", "bowling",
        "games arcade", "football match ticket", "dstv", "outing with friends", "nairobi national park", "karaoke night",
        "gym membership", "swimming", "event ticket", "betting", "pool table", "weekend trip",
    ],
    "eating-out": [
        "restaurant", "cafe", "fast food", "takeaway", "lunch at cafe", "dinner out", "food delivery", "chips", "snacks", "cafeteria", "hotel meal", "eatery", "bakery coffee", "chapati beans", "pizza", "chicken", "fries", "juice bar", "smoothie", "food court",
        "java house", "kfc", "chicken inn", "campus cafeteria", "lunch", "pizza inn", "artcaffe", "chips mayai", "galitos",
        "uber eats", "glovo order", "coffee", "breakfast at mess", "supper hotel", "kibanda lunch", "mutura", "burger",
        "debonairs pizza", "tea and mandazi", "smocha",
    ],
    "personal-care": [
        "pharmacy drugs", "chemist", "beauty shop", "cosmetics", "hair salon", "barber shop", "toiletries", "skin care", "medication", "doctor", "hospital", "dental", "hygiene products", "perfume", "spa", "clinic", "vaseline", "razor", "sanitary towels", "laundry service",
        "kinyozi", "barber", "salon", "hair braiding", "lotion", "toothpaste", "pharmacy", "goodlife pharmacy", "sanitary pads",
        "deodorant", "soap and shampoo", "manicure", "panadol", "clinic visit", "laundry", "dry cleaning", "body spray",
        "nail polish", "haircut", "medicine",
    ],
    "shopping": [
        "clothing store", "shoe shop", "online shopping", "electronics", "accessories", "fashion", "market clothes", "boutique", "phone accessories", "bedding", "furniture", "kitchenware", "household items", "dress", "jacket", "backpack", "headphones", "power bank", "curtains", "mattress",
        "clothes", "shoes", "jumia order", "kilimall", "phone cover", "earphones", "bag", "mitumba", "gikomba market",
        "t-shirt", "jeans", "bedsheets", "phone repair", "charger", "sweater", "watch", "toi market", "sneakers",
        "hoodie", "duvet",
    ],
    "other": [
        "contribution", "donation to church", "gift for friend", "money sent", "loan to friend", "transaction charges", "agent fees", "misc expense", "offering", "support family", "send home", "family support", "zakat", "fundraiser", "penalty", "lost", "tip", "chama fine", "bet", "unknown",
        "gift", "church offering", "harambee contribution", "sent to friend", "lent to roommate", "fine", "donation", "tithe",
        "birthday gift", "send money", "charity", "funeral contribution", "membership fee", "bank charges", "withdrawal fee",
        "lost money", "repay friend", "school trip contribution", "wedding contribution", "misc",
    ],
}

PLACES = ["kilimani", "thika rd", "ruaka", "roysambu", "westlands", "cbd", "kahawa", "garden city", "two rivers", "juja",
          "rongai", "kasarani", "south b", "ngong rd", "usiu", "allsops", "lavington", "kitengela"]
SUFFIXES = ["ltd", "limited", "branch", "kenya", "co", "ent", "shop", "services", "outlet", "store"]
PREFIXES = ["paid to", "payment to", "pay", "buy", "for", "bought", "sent to", "lipa na mpesa", "till"]


def typo(s: str) -> str:
    if len(s) < 5:
        return s
    i = random.randrange(1, len(s) - 1)
    op = random.random()
    if op < 0.4:
        return s[:i] + s[i + 1:]                     # dropped letter
    if op < 0.8:
        return s[:i] + s[i + 1] + s[i] + s[i + 2:]   # swapped letters
    return s[:i] + s[i] + s[i:]                      # doubled letter


def vary(p: str) -> str:
    s = p
    r = random.random()
    if r < 0.25:
        s = f"{s} {random.choice(PLACES)}"
    elif r < 0.4:
        s = f"{s} {random.choice(SUFFIXES)}"
    if random.random() < 0.25:
        s = f"{random.choice(PREFIXES)} {s}"
    if random.random() < 0.2:
        s = f"{s} {random.randint(1, 999)}"          # numbers are stripped by the normaliser
    if random.random() < 0.15:
        s = typo(s)
    c = random.random()
    if c < 0.45:
        s = s.upper()                                # how M-Pesa prints counterparties
    elif c < 0.6:
        s = s.title()
    return s


def main():
    out = Path(__file__).parent / "data" / "categories.csv"
    rows = []
    for label, phrases in PHRASES.items():
        for p in phrases:
            for _ in range(8):
                rows.append((vary(p), label, p))
    random.shuffle(rows)
    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["text", "label", "group"])
        w.writerows(rows)
    print(f"{len(rows)} rows, {len(PHRASES)} categories -> {out}")


if __name__ == "__main__":
    main()
