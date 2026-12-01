// Hazard definitions, level labels, advisory links and recommended actions.
// Every link below was checked to load (HTTP 200) on 2026-12-01.
window.HAZ_CONFIG = {
  levels: {
    0: { label: "Not prone / not listed", color: "#e5e7eb" },
    1: { label: "Low", color: "#7cb342" },
    2: { label: "Medium", color: "#fdd835" },
    3: { label: "High", color: "#fb8c00" },
    4: { label: "Severe", color: "#d32f2f" },
    null: { label: "No data", color: "#c4c4c4" }
  },
  hazards: {
    overall: {
      name: "Overall",
      icon: "◎",
      basis: "Combines the six hazards: Severe = two or more severe hazards, or one severe plus two or more high; High = one severe or two or more high; Medium = one high or two or more medium; Low = the rest."
    },
    earthquake: {
      name: "Earthquake",
      icon: "≋",
      basis: "BIS IS 1893 seismic zones (NDEM/NRSC layer). Zone II = Low, III = Medium, IV = High, V = Severe. District takes the highest zone covering ≥10% of its area.",
      advisories: [
        ["NDMA – Earthquake: what to do", "https://ndma.gov.in/en/earthquake"],
        ["NDMA – Alerts hub", "https://ndma.gov.in/en/alerts-hub"]
      ],
      actions: [
        "Check whether your building follows earthquake-resistant codes (IS 1893 / IS 13920); retrofit weak structures.",
        "Fix heavy furniture and cylinders to walls; keep an emergency kit ready.",
        "During shaking: Drop, Cover, Hold On. Stay away from glass and outer walls."
      ]
    },
    flood: {
      name: "Flood",
      icon: "≈",
      basis: "CWC (2024): share of district area flood-affected during 1986–2022. ≥50% = Severe and ≥15% = High (CWC's own reporting thresholds); 5–15% = Medium; below 5% = Low. Districts not in CWC's >15% list are shown as Low.",
      advisories: [
        ["NDMA – Floods: what to do", "https://ndma.gov.in/en/floods"],
        ["NDMA – Urban floods", "https://ndma.gov.in/en/urban-flood"],
        ["IMD – Flash flood guidance bulletin", "https://mausam.imd.gov.in/responsive/flashFloodBulletin.php"]
      ],
      actions: [
        "Know the nearest raised shelter and evacuation route; keep documents in waterproof bags.",
        "Follow IMD/CWC warnings during the monsoon; move livestock and valuables to higher ground early.",
        "Do not walk or drive through flood water; switch off electricity if water enters the house."
      ]
    },
    cyclone: {
      name: "Cyclone",
      icon: "◉",
      basis: "IMD Cyclone Hazard Prone Districts (2023): P1 very highly prone = Severe, P2 = High, P3 = Medium, P4 = Low. Only 100 coastal / near-coastal districts are classified; all others are not cyclone-prone.",
      advisories: [
        ["IMD – Current cyclone information", "https://mausam.imd.gov.in/responsive/cycloneinformation.php"],
        ["IMD RSMC New Delhi – cyclone bulletins", "https://rsmcnewdelhi.imd.gov.in/"],
        ["NDMA – Cyclone: what to do", "https://ndma.gov.in/en/cyclone"]
      ],
      actions: [
        "Track IMD cyclone bulletins; fishermen should not venture into the sea after a warning.",
        "Identify the nearest cyclone shelter; secure loose roofing and objects.",
        "Evacuate low-lying coastal areas when officials advise; keep a battery radio and torch."
      ]
    },
    drought: {
      name: "Drought",
      icon: "☼",
      basis: "Official list first: districts in the Government of India list of chronically drought-prone districts (Manual for Drought Management, 2009 – including districts later carved out of them) are High, or Severe if IMD's drought vulnerability index is also in the top 25%. Other districts: IMD index in the top 10% = High, top 50% = Medium, rest = Low.",
      advisories: [
        ["IMD – Extended range forecast (rainfall outlook)", "https://mausam.imd.gov.in/responsive/extendedRangeForecast.php"],
        ["IMD Pune – Climate Hazard & Vulnerability Atlas", "https://imdpune.gov.in/hazardatlas/"],
        ["NDMA – Alerts hub", "https://ndma.gov.in/en/alerts-hub"]
      ],
      actions: [
        "Plan water storage and rainwater harvesting before the dry season.",
        "Farmers: follow district agro-advisories, choose drought-tolerant crops, enrol in crop insurance.",
        "Watch for heat stress in people and livestock during long dry spells."
      ]
    },
    heatwave: {
      name: "Heatwave",
      icon: "♨",
      basis: "Official list first: districts in the Health Ministry's 2026 list of the 100 most vulnerable districts for heat stroke cases and deaths are High, or Severe if the heat score is also in the top 25%. Other districts: a heat score in the top 10% = High, top 50% = Medium, rest = Low. The heat score averages two IMD measures: heat wave days in the IMD Pune atlas, and heatwave days per year by IMD's criteria from IMD gridded temperature 1998–2022. IMD heatwave definition: ≥40 °C in plains (≥30 °C hills) with a departure of 4.5 °C+, or ≥45 °C actual.",
      advisories: [
        ["NDMA – Heat wave: what to do", "https://ndma.gov.in/en/heat-wave"],
        ["NCDC – Public health advisory on extreme heat (PDF)", "https://ncdc.mohfw.gov.in/uploads/pdf/5.%20Public%20Health%20Advisory_Extreme%20HeatHeatwave.pdf"],
        ["IMD – District-wise warnings map", "https://mausam.imd.gov.in/responsive/districtWiseWarningGIS.php"]
      ],
      actions: [
        "Drink water often; avoid going out between 12 noon and 3 pm.",
        "Check on elderly people, children, outdoor workers and people with illness.",
        "Know the signs of heat stroke (confusion, hot dry skin) and get medical help quickly."
      ]
    },
    vulnerability: {
      name: "Vulnerability",
      icon: "◐",
      basis: "Social Vulnerability Index from Census 2011: average percentile rank of eight indicators (illiteracy, SC/ST share, no electricity, no toilet, dilapidated houses, no phone, unsafe drinking water, farm labourers). Five equal groups from Very low to Very high."
    },
    landslide: {
      name: "Landslide",
      icon: "⛰",
      basis: "NRSC/ISRO Landslide Atlas of India (2023): exposure rank of 147 hilly districts. Rank 1–25 = Severe, 26–75 = High, 76–147 = Medium. Districts outside the ranking are not classified.",
      advisories: [
        ["NDMA – Landslide: what to do", "https://ndma.gov.in/en/landslide"],
        ["NDMA – Landslide hazard atlas", "https://ndma.gov.in/en/landslide-hazard-atlas"]
      ],
      actions: [
        "Avoid building on steep slopes, near drainage paths or at the base of cut slopes.",
        "During heavy rain watch for cracks, tilting trees or sudden muddy water; move away quickly.",
        "Follow road advisories in hill districts during the monsoon."
      ]
    }
  },
  general: [
    ["NDMA SACHET – national disaster alert portal", "https://sachet.ndma.gov.in/", "SACHET alerts"],
    ["IMD – District-wise warnings (GIS)", "https://mausam.imd.gov.in/responsive/districtWiseWarningGIS.php", "IMD district warnings"],
    ["IMD – District-wise nowcast", "https://mausam.imd.gov.in/responsive/districtWiseNowcastGIS.php", "IMD nowcast"]
  ],
  imdWms: {
    url: "https://reactjs.imd.gov.in/geoserver/imd/wms",
    layers: "imd:Warnings_StateDistrict_Merged",
    env: "day:Day1_Color"
  }
};
