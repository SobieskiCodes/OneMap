"""
Fake data generation for OneMap — generates synthetic pharmaceutical supply chain events.

This module provides the data generation logic. Events are created via the API endpoint
at POST /api/generate/fake-data, which creates a proper DataSource that can be
toggled/deleted like any other source.

Profiles:
    demo:   ~70k events (2023-2025)
    medium: ~250k events (2022-2025)
    large:  ~500k events (2021-2025)
    stress: ~1M events (2020-2025)
"""
import random
from datetime import datetime, timedelta
from typing import Generator

# ── Profiles ────────────────────────────────────────────────────────────
PROFILES = {
    "demo":   {"target": 70000,   "start": "2023-01-01", "end": "2025-06-30", "growth": 2.0},
    "medium": {"target": 250000,  "start": "2022-01-01", "end": "2025-06-30", "growth": 2.2},
    "large":  {"target": 500000,  "start": "2021-01-01", "end": "2025-06-30", "growth": 2.5},
    "stress": {"target": 1000000, "start": "2020-01-01", "end": "2025-06-30", "growth": 2.8},
}

# ── Manufacturers ────────────────────────────────────────────────────
MANUFACTURERS = [
    # Phase 0 — initial (Jan 2023)
    {"name": "Teva Sellersville Plant", "city": "Sellersville", "state": "PA", "lat": 40.3552, "lng": -75.3105, "company": "Teva Pharmaceuticals", "phase": 0},
    {"name": "Pfizer Kalamazoo", "city": "Kalamazoo", "state": "MI", "lat": 42.2917, "lng": -85.5872, "company": "Pfizer", "phase": 0},
    {"name": "Johnson & Johnson New Brunswick", "city": "New Brunswick", "state": "NJ", "lat": 40.4862, "lng": -74.4518, "company": "Johnson & Johnson", "phase": 0},
    {"name": "Merck West Point", "city": "West Point", "state": "PA", "lat": 40.2016, "lng": -75.5632, "company": "Merck", "phase": 0},
    {"name": "AbbVie North Chicago", "city": "North Chicago", "state": "IL", "lat": 42.3256, "lng": -87.8412, "company": "AbbVie", "phase": 0},
    {"name": "Bristol-Myers Squibb Princeton", "city": "Princeton", "state": "NJ", "lat": 40.3573, "lng": -74.6672, "company": "Bristol-Myers Squibb", "phase": 0},
    {"name": "Eli Lilly Indianapolis", "city": "Indianapolis", "state": "IN", "lat": 39.7684, "lng": -86.1581, "company": "Eli Lilly", "phase": 0},
    {"name": "Amgen Thousand Oaks", "city": "Thousand Oaks", "state": "CA", "lat": 34.1706, "lng": -118.8376, "company": "Amgen", "phase": 0},
    # Phase 1 — Jul 2023
    {"name": "Gilead Foster City", "city": "Foster City", "state": "CA", "lat": 37.5585, "lng": -122.2711, "company": "Gilead Sciences", "phase": 1},
    {"name": "Regeneron Tarrytown", "city": "Tarrytown", "state": "NY", "lat": 41.0632, "lng": -73.8587, "company": "Regeneron", "phase": 1},
    {"name": "Lupin Baltimore Plant", "city": "Baltimore", "state": "MD", "lat": 39.2904, "lng": -76.6122, "company": "Lupin Pharmaceuticals", "phase": 1},
    # Phase 2 — Jan 2024
    {"name": "Aurobindo Dayton Plant", "city": "Dayton", "state": "NJ", "lat": 40.3726, "lng": -74.5132, "company": "Aurobindo Pharma", "phase": 2},
    {"name": "Mylan Morgantown", "city": "Morgantown", "state": "WV", "lat": 39.6295, "lng": -79.9559, "company": "Mylan", "phase": 2},
    {"name": "Sandoz Princeton", "city": "Princeton", "state": "NJ", "lat": 40.3487, "lng": -74.6593, "company": "Sandoz", "phase": 2},
    # Phase 3 — Jul 2024
    {"name": "Hikma Columbus", "city": "Columbus", "state": "OH", "lat": 39.9612, "lng": -82.9988, "company": "Hikma Pharmaceuticals", "phase": 3},
    {"name": "Sun Pharma Halol", "city": "Cranbury", "state": "NJ", "lat": 40.3112, "lng": -74.5146, "company": "Sun Pharmaceutical", "phase": 3},
    {"name": "Cipla Mumbai USA", "city": "Central Islip", "state": "NY", "lat": 40.7901, "lng": -73.2018, "company": "Cipla", "phase": 3},
    # Phase 4 — Jan 2025
    {"name": "Baxter Deerfield", "city": "Deerfield", "state": "IL", "lat": 42.1711, "lng": -87.8445, "company": "Baxter International", "phase": 4},
    {"name": "Novartis East Hanover", "city": "East Hanover", "state": "NJ", "lat": 40.8198, "lng": -74.3649, "company": "Novartis", "phase": 4},
    {"name": "Sanofi Bridgewater", "city": "Bridgewater", "state": "NJ", "lat": 40.5934, "lng": -74.6310, "company": "Sanofi", "phase": 4},
]

# Extended manufacturers for medium/large/stress profiles
EXTENDED_MANUFACTURERS = [
    # Phase 5 — US expansion + Canada + Mexico
    {"name": "Viatris Canonsburg", "city": "Canonsburg", "state": "PA", "lat": 40.2626, "lng": -80.1873, "company": "Viatris", "phase": 5},
    {"name": "Fresenius Kabi Wilson", "city": "Wilson", "state": "NC", "lat": 35.7212, "lng": -77.9153, "company": "Fresenius Kabi", "phase": 5},
    {"name": "Amneal Bridgewater", "city": "Bridgewater", "state": "NJ", "lat": 40.5934, "lng": -74.6310, "company": "Amneal Pharmaceuticals", "phase": 5},
    {"name": "Apotex Toronto", "city": "Toronto", "state": "ON", "lat": 43.6532, "lng": -79.3832, "company": "Apotex", "phase": 5},
    {"name": "Teva Mexico City", "city": "Mexico City", "state": "CDMX", "lat": 19.4326, "lng": -99.1332, "company": "Teva Pharmaceuticals", "phase": 5},
    {"name": "Biogen Cambridge", "city": "Cambridge", "state": "MA", "lat": 42.3736, "lng": -71.1097, "company": "Biogen", "phase": 5},
    # Phase 6 — Western Europe
    {"name": "GSK Brentford", "city": "London", "state": "UK", "lat": 51.5074, "lng": -0.1278, "company": "GlaxoSmithKline", "phase": 6},
    {"name": "AstraZeneca Cambridge UK", "city": "Cambridge", "state": "UK", "lat": 52.2053, "lng": 0.1218, "company": "AstraZeneca", "phase": 6},
    {"name": "Sanofi Paris", "city": "Paris", "state": "FR", "lat": 48.8566, "lng": 2.3522, "company": "Sanofi", "phase": 6},
    {"name": "Bayer Leverkusen", "city": "Leverkusen", "state": "DE", "lat": 51.0459, "lng": 6.9840, "company": "Bayer", "phase": 6},
    {"name": "Roche Basel", "city": "Basel", "state": "CH", "lat": 47.5596, "lng": 7.5886, "company": "Roche", "phase": 6},
    {"name": "Novo Nordisk Copenhagen", "city": "Copenhagen", "state": "DK", "lat": 55.6761, "lng": 12.5683, "company": "Novo Nordisk", "phase": 6},
    # Phase 7 — Asia Pacific + South America
    {"name": "Takeda Tokyo", "city": "Tokyo", "state": "JP", "lat": 35.6762, "lng": 139.6503, "company": "Takeda", "phase": 7},
    {"name": "Samsung Biologics Incheon", "city": "Incheon", "state": "KR", "lat": 37.4563, "lng": 126.7052, "company": "Samsung Biologics", "phase": 7},
    {"name": "Sun Pharma Mumbai", "city": "Mumbai", "state": "IN", "lat": 19.0760, "lng": 72.8777, "company": "Sun Pharmaceutical", "phase": 7},
    {"name": "CSL Seqirus Melbourne", "city": "Melbourne", "state": "AU", "lat": -37.8136, "lng": 144.9631, "company": "CSL", "phase": 7},
    {"name": "EMS Hortolandia", "city": "São Paulo", "state": "BR", "lat": -23.5505, "lng": -46.6333, "company": "EMS", "phase": 7},
]

# ── Distributors ─────────────────────────────────────────────────────
DISTRIBUTORS = [
    # Phase 0
    {"name": "McKesson DC Philadelphia", "city": "Philadelphia", "state": "PA", "lat": 39.9526, "lng": -75.1652, "phase": 0},
    {"name": "McKesson DC Dallas", "city": "Dallas", "state": "TX", "lat": 32.7767, "lng": -96.7970, "phase": 0},
    {"name": "McKesson DC Sacramento", "city": "Sacramento", "state": "CA", "lat": 38.5816, "lng": -121.4944, "phase": 0},
    {"name": "Cardinal Health Columbus", "city": "Columbus", "state": "OH", "lat": 39.9612, "lng": -82.9988, "phase": 0},
    {"name": "Cardinal Health Chicago", "city": "Chicago", "state": "IL", "lat": 41.8781, "lng": -87.6298, "phase": 0},
    {"name": "AmerisourceBergen Chesterbrook", "city": "Chesterbrook", "state": "PA", "lat": 40.0658, "lng": -75.4702, "phase": 0},
    # Phase 1
    {"name": "Cardinal Health Denver", "city": "Denver", "state": "CO", "lat": 39.7392, "lng": -104.9903, "phase": 1},
    {"name": "AmerisourceBergen Phoenix", "city": "Phoenix", "state": "AZ", "lat": 33.4484, "lng": -112.0740, "phase": 1},
    {"name": "AmerisourceBergen Atlanta", "city": "Atlanta", "state": "GA", "lat": 33.7490, "lng": -84.3880, "phase": 1},
    # Phase 2
    {"name": "Morris & Dickson Shreveport", "city": "Shreveport", "state": "LA", "lat": 32.5252, "lng": -93.7502, "phase": 2},
    {"name": "HD Smith Springfield", "city": "Springfield", "state": "IL", "lat": 39.7817, "lng": -89.6501, "phase": 2},
    {"name": "Rochester Drug Buffalo", "city": "Buffalo", "state": "NY", "lat": 42.8864, "lng": -78.8784, "phase": 2},
    # Phase 3
    {"name": "McKesson DC Seattle", "city": "Seattle", "state": "WA", "lat": 47.6062, "lng": -122.3321, "phase": 3},
    {"name": "Cardinal Health Tampa", "city": "Tampa", "state": "FL", "lat": 27.9506, "lng": -82.4572, "phase": 3},
    # Phase 4
    {"name": "AmerisourceBergen Minneapolis", "city": "Minneapolis", "state": "MN", "lat": 44.9778, "lng": -93.2650, "phase": 4},
]

# Extended distributors for medium/large/stress profiles
EXTENDED_DISTRIBUTORS = [
    # Phase 5
    {"name": "McKesson DC Miami", "city": "Miami", "state": "FL", "lat": 25.7617, "lng": -80.1918, "phase": 5},
    {"name": "Cardinal Health Boston", "city": "Boston", "state": "MA", "lat": 42.3601, "lng": -71.0589, "phase": 5},
    {"name": "McKesson Canada Toronto", "city": "Toronto", "state": "ON", "lat": 43.6532, "lng": -79.3832, "phase": 5},
    {"name": "Nadro Mexico City", "city": "Mexico City", "state": "CDMX", "lat": 19.4326, "lng": -99.1332, "phase": 5},
    # Phase 6
    {"name": "Alliance Healthcare London", "city": "London", "state": "UK", "lat": 51.5074, "lng": -0.1278, "phase": 6},
    {"name": "Phoenix Group Mannheim", "city": "Mannheim", "state": "DE", "lat": 49.4875, "lng": 8.4660, "phase": 6},
    {"name": "OCP Paris", "city": "Paris", "state": "FR", "lat": 48.8566, "lng": 2.3522, "phase": 6},
    # Phase 7
    {"name": "Alfresa Tokyo", "city": "Tokyo", "state": "JP", "lat": 35.6762, "lng": 139.6503, "phase": 7},
    {"name": "Zuellig Pharma Singapore", "city": "Singapore", "state": "SG", "lat": 1.3521, "lng": 103.8198, "phase": 7},
    {"name": "Santa Cruz Distribuidora São Paulo", "city": "São Paulo", "state": "BR", "lat": -23.5505, "lng": -46.6333, "phase": 7},
]

# ── Dispensers (Pharmacies + Hospitals) ──────────────────────────────
DISPENSERS = [
    # Phase 0
    {"name": "CVS Pharmacy #4821", "city": "Cherry Hill", "state": "NJ", "lat": 39.9357, "lng": -75.0307, "type": "pharmacy", "phase": 0},
    {"name": "Walgreens #12456", "city": "Boston", "state": "MA", "lat": 42.3601, "lng": -71.0589, "type": "pharmacy", "phase": 0},
    {"name": "Rite Aid #7823", "city": "Seattle", "state": "WA", "lat": 47.6062, "lng": -122.3321, "type": "pharmacy", "phase": 0},
    {"name": "CVS Pharmacy #5123", "city": "Miami", "state": "FL", "lat": 25.7617, "lng": -80.1918, "type": "pharmacy", "phase": 0},
    {"name": "Walgreens #9876", "city": "Houston", "state": "TX", "lat": 29.7604, "lng": -95.3698, "type": "pharmacy", "phase": 0},
    {"name": "Massachusetts General Hospital", "city": "Boston", "state": "MA", "lat": 42.3631, "lng": -71.0686, "type": "hospital", "phase": 0},
    {"name": "Johns Hopkins Hospital", "city": "Baltimore", "state": "MD", "lat": 39.2967, "lng": -76.5928, "type": "hospital", "phase": 0},
    {"name": "Mayo Clinic Rochester", "city": "Rochester", "state": "MN", "lat": 44.0225, "lng": -92.4699, "type": "hospital", "phase": 0},
    {"name": "Cleveland Clinic", "city": "Cleveland", "state": "OH", "lat": 41.5020, "lng": -81.6213, "type": "hospital", "phase": 0},
    {"name": "UCLA Medical Center", "city": "Los Angeles", "state": "CA", "lat": 34.0663, "lng": -118.4461, "type": "hospital", "phase": 0},
    # Phase 1
    {"name": "Mount Sinai Hospital", "city": "New York", "state": "NY", "lat": 40.7902, "lng": -73.9524, "type": "hospital", "phase": 1},
    {"name": "Northwestern Memorial Hospital", "city": "Chicago", "state": "IL", "lat": 41.8946, "lng": -87.6199, "type": "hospital", "phase": 1},
    {"name": "CVS Pharmacy #2298", "city": "Atlanta", "state": "GA", "lat": 33.7490, "lng": -84.3880, "type": "pharmacy", "phase": 1},
    {"name": "Walgreens #7712", "city": "Dallas", "state": "TX", "lat": 32.7767, "lng": -96.7970, "type": "pharmacy", "phase": 1},
    # Phase 2
    {"name": "Emory University Hospital", "city": "Atlanta", "state": "GA", "lat": 33.7943, "lng": -84.3234, "type": "hospital", "phase": 2},
    {"name": "Houston Methodist Hospital", "city": "Houston", "state": "TX", "lat": 29.7105, "lng": -95.3997, "type": "hospital", "phase": 2},
    {"name": "CVS Pharmacy #9023", "city": "San Francisco", "state": "CA", "lat": 37.7749, "lng": -122.4194, "type": "pharmacy", "phase": 2},
    {"name": "Walgreens #8834", "city": "Charlotte", "state": "NC", "lat": 35.2271, "lng": -80.8431, "type": "pharmacy", "phase": 2},
    # Phase 3
    {"name": "UCSF Medical Center", "city": "San Francisco", "state": "CA", "lat": 37.7631, "lng": -122.4576, "type": "hospital", "phase": 3},
    {"name": "Duke University Hospital", "city": "Durham", "state": "NC", "lat": 36.0085, "lng": -78.9390, "type": "hospital", "phase": 3},
    {"name": "Walgreens #2278", "city": "Las Vegas", "state": "NV", "lat": 36.1699, "lng": -115.1398, "type": "pharmacy", "phase": 3},
    {"name": "CVS Pharmacy #5567", "city": "Kansas City", "state": "MO", "lat": 39.0997, "lng": -94.5786, "type": "pharmacy", "phase": 3},
    # Phase 4
    {"name": "Vanderbilt University Medical Center", "city": "Nashville", "state": "TN", "lat": 36.1416, "lng": -86.8025, "type": "hospital", "phase": 4},
    {"name": "University of Michigan Hospital", "city": "Ann Arbor", "state": "MI", "lat": 42.2808, "lng": -83.7430, "type": "hospital", "phase": 4},
    {"name": "Walgreens #3317", "city": "New Orleans", "state": "LA", "lat": 29.9511, "lng": -90.0715, "type": "pharmacy", "phase": 4},
    {"name": "CVS Pharmacy #6690", "city": "Memphis", "state": "TN", "lat": 35.1495, "lng": -90.0490, "type": "pharmacy", "phase": 4},
]

# Extended dispensers for medium/large/stress profiles
EXTENDED_DISPENSERS = [
    # Phase 5
    {"name": "Penn Medicine Philadelphia", "city": "Philadelphia", "state": "PA", "lat": 39.9496, "lng": -75.1934, "type": "hospital", "phase": 5},
    {"name": "Toronto General Hospital", "city": "Toronto", "state": "ON", "lat": 43.6596, "lng": -79.3880, "type": "hospital", "phase": 5},
    {"name": "Shoppers Drug Mart Toronto", "city": "Toronto", "state": "ON", "lat": 43.6532, "lng": -79.3832, "type": "pharmacy", "phase": 5},
    {"name": "Hospital Angeles Mexico City", "city": "Mexico City", "state": "CDMX", "lat": 19.4326, "lng": -99.1332, "type": "hospital", "phase": 5},
    {"name": "Farmacias del Ahorro CDMX", "city": "Mexico City", "state": "CDMX", "lat": 19.4326, "lng": -99.1332, "type": "pharmacy", "phase": 5},
    # Phase 6
    {"name": "Guy's Hospital London", "city": "London", "state": "UK", "lat": 51.5034, "lng": -0.0872, "type": "hospital", "phase": 6},
    {"name": "Charite Berlin", "city": "Berlin", "state": "DE", "lat": 52.5260, "lng": 13.3777, "type": "hospital", "phase": 6},
    {"name": "Boots London", "city": "London", "state": "UK", "lat": 51.5074, "lng": -0.1278, "type": "pharmacy", "phase": 6},
    {"name": "DocMorris Berlin", "city": "Berlin", "state": "DE", "lat": 52.5200, "lng": 13.4050, "type": "pharmacy", "phase": 6},
    # Phase 7
    {"name": "University of Tokyo Hospital", "city": "Tokyo", "state": "JP", "lat": 35.7126, "lng": 139.7630, "type": "hospital", "phase": 7},
    {"name": "Singapore General Hospital", "city": "Singapore", "state": "SG", "lat": 1.2789, "lng": 103.8358, "type": "hospital", "phase": 7},
    {"name": "Hospital Albert Einstein São Paulo", "city": "São Paulo", "state": "BR", "lat": -23.5995, "lng": -46.6710, "type": "hospital", "phase": 7},
    {"name": "Tsuruha Drug Tokyo", "city": "Tokyo", "state": "JP", "lat": 35.6762, "lng": 139.6503, "type": "pharmacy", "phase": 7},
    {"name": "Guardian Singapore", "city": "Singapore", "state": "SG", "lat": 1.3521, "lng": 103.8198, "type": "pharmacy", "phase": 7},
]

# ── Drugs ────────────────────────────────────────────────────────────
DRUGS = [
    # Phase 0 — high-volume generics
    {"name": "Amoxicillin 500mg", "ndc": "0093-2264-01", "phase": 0},
    {"name": "Lisinopril 10mg", "ndc": "0093-1040-01", "phase": 0},
    {"name": "Metformin 500mg", "ndc": "0093-7267-01", "phase": 0},
    {"name": "Atorvastatin 20mg", "ndc": "0093-5057-01", "phase": 0},
    {"name": "Omeprazole 20mg", "ndc": "0093-7385-01", "phase": 0},
    # Phase 1
    {"name": "Amlodipine 5mg", "ndc": "0093-5167-01", "phase": 1},
    {"name": "Metoprolol 50mg", "ndc": "0093-5194-01", "phase": 1},
    {"name": "Losartan 50mg", "ndc": "0093-7367-01", "phase": 1},
    {"name": "Gabapentin 300mg", "ndc": "0093-5160-01", "phase": 1},
    {"name": "Sertraline 50mg", "ndc": "0093-7207-01", "phase": 1},
    # Phase 2
    {"name": "Levothyroxine 50mcg", "ndc": "0093-5200-01", "phase": 2},
    {"name": "Acetaminophen 500mg", "ndc": "0093-0150-01", "phase": 2},
    {"name": "Ibuprofen 200mg", "ndc": "0093-0168-01", "phase": 2},
    {"name": "Hydrochlorothiazide 25mg", "ndc": "0093-5210-01", "phase": 2},
    {"name": "Albuterol Inhaler", "ndc": "0093-8100-01", "phase": 2},
    # Phase 3
    {"name": "Montelukast 10mg", "ndc": "0093-7390-01", "phase": 3},
    {"name": "Escitalopram 10mg", "ndc": "0093-5240-01", "phase": 3},
    {"name": "Pantoprazole 40mg", "ndc": "0093-5250-01", "phase": 3},
    {"name": "Prednisone 10mg", "ndc": "0093-5260-01", "phase": 3},
    {"name": "Rosuvastatin 10mg", "ndc": "0093-5270-01", "phase": 3},
    # Phase 4
    {"name": "Duloxetine 30mg", "ndc": "0093-5280-01", "phase": 4},
    {"name": "Tamsulosin 0.4mg", "ndc": "0093-5290-01", "phase": 4},
    {"name": "Clopidogrel 75mg", "ndc": "0093-5300-01", "phase": 4},
    {"name": "Fluticasone Nasal Spray", "ndc": "0093-8200-01", "phase": 4},
    {"name": "Meloxicam 15mg", "ndc": "0093-5310-01", "phase": 4},
]

EXTENDED_DRUGS = [
    {"name": "Aspirin 81mg", "ndc": "0093-0081-01", "phase": 5},
    {"name": "Metformin 1000mg", "ndc": "0093-7268-01", "phase": 5},
    {"name": "Lisinopril 20mg", "ndc": "0093-1041-01", "phase": 5},
    {"name": "Simvastatin 20mg", "ndc": "0093-5058-01", "phase": 5},
    {"name": "Omeprazole 40mg", "ndc": "0093-7386-01", "phase": 5},
    {"name": "Amlodipine 10mg", "ndc": "0093-5168-01", "phase": 6},
    {"name": "Metoprolol 100mg", "ndc": "0093-5195-01", "phase": 6},
    {"name": "Losartan 100mg", "ndc": "0093-7368-01", "phase": 6},
    {"name": "Gabapentin 600mg", "ndc": "0093-5161-01", "phase": 7},
    {"name": "Sertraline 100mg", "ndc": "0093-7208-01", "phase": 7},
]

# Phase start dates
PHASE_DATES = [
    datetime(2023, 1, 1),   # Phase 0
    datetime(2023, 7, 1),   # Phase 1
    datetime(2024, 1, 1),   # Phase 2
    datetime(2024, 7, 1),   # Phase 3
    datetime(2025, 1, 1),   # Phase 4
    datetime(2020, 1, 1),   # Phase 5 — extended (for profiles with earlier start)
    datetime(2020, 7, 1),   # Phase 6
    datetime(2021, 1, 1),   # Phase 7
]


def get_active(items: list, current_date: datetime) -> list:
    """Return items whose phase has started by the given date."""
    return [item for item in items if PHASE_DATES[item["phase"]] <= current_date]


def get_entity_lists(profile: str) -> tuple:
    """Return entity lists based on profile."""
    manufacturers = list(MANUFACTURERS)
    distributors = list(DISTRIBUTORS)
    dispensers = list(DISPENSERS)
    drugs = list(DRUGS)

    if profile in ("medium", "large", "stress"):
        manufacturers.extend(EXTENDED_MANUFACTURERS)
        distributors.extend(EXTENDED_DISTRIBUTORS)
        dispensers.extend(EXTENDED_DISPENSERS)
        drugs.extend(EXTENDED_DRUGS)

    return manufacturers, distributors, dispensers, drugs


def generate_supply_chain_events(
    start_date: datetime,
    drug: dict,
    manufacturer: dict,
    active_distributors: list,
    active_dispensers: list,
) -> list[dict]:
    """Generate a chain of events: manufactured -> shipped -> received -> dispensed."""
    events = []
    batch_lot = f"LOT-{random.randint(100000, 999999)}"
    quantity = random.randint(100, 5000)

    # 1. Manufacturing
    events.append({
        "ndc_code": drug["ndc"],
        "drug_name": drug["name"],
        "manufacturer": manufacturer["company"],
        "batch_lot": batch_lot,
        "event_type": "manufactured",
        "entity_name": manufacturer["name"],
        "entity_type": "manufacturer",
        "latitude": manufacturer["lat"],
        "longitude": manufacturer["lng"],
        "city": manufacturer["city"],
        "state": manufacturer["state"],
        "event_date": start_date.isoformat(),
        "quantity": quantity,
    })

    # 2. Shipped to distributor
    ship_date = start_date + timedelta(days=random.randint(1, 3))
    distributor = random.choice(active_distributors)
    events.append({
        "ndc_code": drug["ndc"],
        "drug_name": drug["name"],
        "manufacturer": manufacturer["company"],
        "batch_lot": batch_lot,
        "event_type": "shipped",
        "entity_name": distributor["name"],
        "entity_type": "distributor",
        "latitude": distributor["lat"],
        "longitude": distributor["lng"],
        "city": distributor["city"],
        "state": distributor["state"],
        "event_date": ship_date.isoformat(),
        "quantity": quantity,
    })

    # 3. Received at distributor
    receive_date = ship_date + timedelta(days=random.randint(1, 2))
    events.append({
        "ndc_code": drug["ndc"],
        "drug_name": drug["name"],
        "manufacturer": manufacturer["company"],
        "batch_lot": batch_lot,
        "event_type": "received",
        "entity_name": distributor["name"],
        "entity_type": "distributor",
        "latitude": distributor["lat"],
        "longitude": distributor["lng"],
        "city": distributor["city"],
        "state": distributor["state"],
        "event_date": receive_date.isoformat(),
        "quantity": quantity,
    })

    # 4. Dispensed to 1-3 locations
    num_dispenses = random.randint(1, 3)
    dispensers = random.sample(active_dispensers, min(len(active_dispensers), num_dispenses))

    for dispenser in dispensers:
        dispense_date = receive_date + timedelta(days=random.randint(1, 7))
        dispense_qty = quantity // len(dispensers)
        events.append({
            "ndc_code": drug["ndc"],
            "drug_name": drug["name"],
            "manufacturer": manufacturer["company"],
            "batch_lot": batch_lot,
            "event_type": "dispensed",
            "entity_name": dispenser["name"],
            "entity_type": dispenser["type"],
            "latitude": dispenser["lat"],
            "longitude": dispenser["lng"],
            "city": dispenser["city"],
            "state": dispenser["state"],
            "event_date": dispense_date.isoformat(),
            "quantity": dispense_qty,
        })

    return events


def generate_events(profile: str = "demo") -> Generator[dict, None, None]:
    """Generate fake supply chain events for the given profile.

    Yields event dictionaries one at a time (memory efficient for large datasets).
    Events do NOT include data_source_id - that's added during import.
    """
    config = PROFILES.get(profile, PROFILES["demo"])
    target_events = config["target"]
    start_date = datetime.strptime(config["start"], "%Y-%m-%d")
    end_date = datetime.strptime(config["end"], "%Y-%m-%d")
    growth_power = config["growth"]

    manufacturers, distributors, dispensers, drugs = get_entity_lists(profile)

    total_days = (end_date - start_date).days
    if total_days <= 0:
        return

    # Calculate chains needed (~5 events per chain)
    target_chains = target_events / 5
    base_chains = 2
    avg_needed = target_chains / total_days
    max_chains = base_chains + (growth_power + 1) * (avg_needed - base_chains)
    max_chains = max(base_chains + 1, max_chains)

    current_date = start_date

    while current_date < end_date:
        progress = (current_date - start_date).days / total_days
        ramp = progress ** growth_power

        chains_today = int(base_chains + (max_chains - base_chains) * ramp)
        chains_today = max(1, chains_today + random.randint(-1, 1))

        active_drugs = get_active(drugs, current_date)
        active_mfgs = get_active(manufacturers, current_date)
        active_dists = get_active(distributors, current_date)
        active_disps = get_active(dispensers, current_date)

        for _ in range(chains_today):
            drug = random.choice(active_drugs)
            manufacturer = random.choice(active_mfgs)
            chain = generate_supply_chain_events(
                current_date + timedelta(hours=random.randint(0, 23), minutes=random.randint(0, 59)),
                drug,
                manufacturer,
                active_dists,
                active_disps,
            )
            for event in chain:
                yield event

        current_date += timedelta(days=1)


def get_profile_info(profile: str) -> dict:
    """Get information about a profile without generating events."""
    config = PROFILES.get(profile, PROFILES["demo"])
    return {
        "profile": profile,
        "target_events": config["target"],
        "start_date": config["start"],
        "end_date": config["end"],
        "description": f"~{config['target']:,} synthetic supply chain events from {config['start']} to {config['end']}",
    }


def list_profiles() -> list[dict]:
    """List all available profiles with their info."""
    return [get_profile_info(p) for p in PROFILES.keys()]
