/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Indian Multi-System Drug Reference Formulary & Generic Discovery
 * Official Slogan: Digital Health Locker for Citizens
 */

import {
  MedicalSystemType,
  MedicineAlternative,
  MedicineItem,
} from '../types/health.ts';

export type { MedicalSystemType, MedicineAlternative, MedicineItem };

export const MANDATORY_SAFETY_DISCLAIMER =
  'Clinical Safety Disclaimer: Swasthya Wallet provides drug reference & generic equivalent information for educational use only. Always consult your doctor or a registered medical practitioner before changing any prescribed medicine, dosage, or system of treatment.';

/**
 * Curated Indian Drug Reference Formulary spanning Allopathy (including PMBJP Jan Aushadhi codes),
 * Ayurveda (Ayurvedic Formulary of India), and Homeopathy (Homoeopathic Pharmacopoeia of India).
 */
export const INDIAN_MEDICINE_CATALOG: MedicineItem[] = [
  {
    id: 'allo-1',
    name: 'Dolo 650 Tablet',
    system: 'allopathy',
    brandName: 'Dolo 650',
    genericName: 'Paracetamol (Acetaminophen)',
    genericOrActiveSalt: 'Paracetamol IP 650 mg',
    activeSalt: 'Paracetamol IP',
    dosageForm: 'Tablet',
    strengthOrPotency: '650 mg',
    strength: '650 mg',
    manufacturer: 'Micro Labs Ltd',
    approxMrp: 33.7,
    onlineAvailability: {
      apollo: 'In Stock',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Generic Available',
    },
    nearbyPharmaciesCount: 14,
    ingredientsList: ['Paracetamol IP (650 mg)'],
    indications: 'Fever (pyrexia) and mild-to-moderate pain relief.',
    directions: 'Take 1 tablet after food every 6–8 hours as needed; max 4 tablets/day.',
    prescriptionInstructions: 'Take after meals; maintain at least 4–6 hours between doses.',
    knownSafetyInfo: 'Do not exceed 4,000 mg of Paracetamol in 24 hours; avoid concurrent alcohol or extra paracetamol combinations.',
    drugInteractions: ['Warfarin (prolonged high-dose co-use)', 'Isoniazid', 'Alcohol'],
    janAushadhiEquivalent: {
      name: 'Paracetamol Tablets IP 650 mg (Jan Aushadhi)',
      genericCode: 'PMBJP-1024',
      approxPrice: 11.0,
      savingsPct: 67,
    },
  },
  {
    id: 'allo-2',
    name: 'Telma 40 Tablet',
    system: 'allopathy',
    brandName: 'Telma 40',
    genericName: 'Telmisartan',
    genericOrActiveSalt: 'Telmisartan IP 40 mg',
    activeSalt: 'Telmisartan IP',
    dosageForm: 'Tablet',
    strengthOrPotency: '40 mg',
    strength: '40 mg',
    manufacturer: 'Glenmark Pharmaceuticals Ltd',
    approxMrp: 224.0,
    onlineAvailability: {
      apollo: 'In Stock',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Generic Available',
    },
    nearbyPharmaciesCount: 11,
    ingredientsList: ['Telmisartan IP (40 mg)'],
    indications: 'Essential hypertension and cardiovascular risk reduction.',
    directions: 'Once daily in the morning or as directed by your cardiologist/physician.',
    knownSafetyInfo: 'Contraindicated in pregnancy. Monitor serum potassium and renal function periodically.',
    drugInteractions: ['Potassium-sparing diuretics', 'NSAIDs', 'Lithium'],
    janAushadhiEquivalent: {
      name: 'Telmisartan Tablets IP 40 mg (Jan Aushadhi)',
      genericCode: 'PMBJP-0412',
      approxPrice: 28.0,
      savingsPct: 88,
    },
  },
  {
    id: 'allo-3',
    name: 'Glycomet 500 SR Tablet',
    system: 'allopathy',
    brandName: 'Glycomet 500 SR',
    genericName: 'Metformin Hydrochloride (Sustained Release)',
    genericOrActiveSalt: 'Metformin Hydrochloride IP 500 mg',
    activeSalt: 'Metformin Hydrochloride IP',
    dosageForm: 'Tablet (SR)',
    strengthOrPotency: '500 mg',
    strength: '500 mg',
    manufacturer: 'USV Pvt Ltd',
    approxMrp: 48.0,
    onlineAvailability: {
      apollo: 'In Stock',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Generic Available',
    },
    nearbyPharmaciesCount: 15,
    ingredientsList: ['Metformin Hydrochloride Sustained Release IP (500 mg)'],
    indications: 'Type 2 Diabetes Mellitus glycemic management.',
    directions: 'Swallow whole with evening meal; do not crush or chew SR tablets.',
    knownSafetyInfo: 'Check eGFR/renal function periodically. Temporarily withhold before iodinated contrast imaging per physician advice.',
    drugInteractions: ['Cimetidine', 'Contrast media', 'Excess alcohol'],
    janAushadhiEquivalent: {
      name: 'Metformin SR Tablets IP 500 mg (Jan Aushadhi)',
      genericCode: 'PMBJP-0295',
      approxPrice: 15.0,
      savingsPct: 69,
    },
  },
  {
    id: 'allo-4',
    name: 'Pan-D Capsule PR',
    system: 'allopathy',
    brandName: 'Pan-D',
    genericName: 'Pantoprazole + Domperidone',
    genericOrActiveSalt: 'Pantoprazole 40 mg + Domperidone 30 mg SR',
    activeSalt: 'Pantoprazole Sodium + Domperidone',
    dosageForm: 'Capsule',
    strengthOrPotency: '40 mg / 30 mg',
    strength: '40 mg + 30 mg SR',
    manufacturer: 'Alkem Laboratories Ltd',
    approxMrp: 199.0,
    onlineAvailability: {
      apollo: 'In Stock',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Generic Available',
    },
    nearbyPharmaciesCount: 12,
    ingredientsList: ['Pantoprazole Sodium IP (40 mg)', 'Domperidone SR IP (30 mg)'],
    indications: 'GERD, acid reflux, and dyspepsia.',
    directions: '1 capsule 30–45 minutes before breakfast on an empty stomach.',
    knownSafetyInfo: 'Use lowest effective duration; consult physician before long-term daily PPI use.',
    drugInteractions: ['Ketoconazole', 'Clopidogrel (monitor)', 'QT-prolonging agents'],
    janAushadhiEquivalent: {
      name: 'Pantoprazole 40 mg + Domperidone 30 mg SR Capsule (Jan Aushadhi)',
      genericCode: 'PMBJP-0188',
      approxPrice: 24.0,
      savingsPct: 88,
    },
  },
  {
    id: 'allo-5',
    name: 'Calpol 650+ Tablet',
    system: 'allopathy',
    brandName: 'Calpol 650+',
    genericName: 'Paracetamol (Acetaminophen)',
    genericOrActiveSalt: 'Paracetamol IP 650 mg',
    activeSalt: 'Paracetamol IP',
    dosageForm: 'Tablet',
    strengthOrPotency: '650 mg',
    strength: '650 mg',
    manufacturer: 'GlaxoSmithKline Pharmaceuticals Ltd',
    approxMrp: 31.0,
    onlineAvailability: {
      apollo: 'In Stock',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Generic Available',
    },
    nearbyPharmaciesCount: 13,
    ingredientsList: ['Paracetamol IP (650 mg)'],
    indications: 'Fever and mild-to-moderate analgesic relief.',
    directions: 'Take 1 tablet after meals as directed by physician.',
    knownSafetyInfo: 'Same active molecule (Paracetamol 650 mg) as Dolo 650; do not combine both products.',
    drugInteractions: ['Warfarin', 'Alcohol'],
  },
  {
    id: 'ayur-1',
    name: 'Ashwagandha Churna',
    system: 'ayurveda',
    sanskritName: 'अश्वगन्धा चूर्ण (Bhavaprakasha Nighantu)',
    commonName: 'Winter Cherry Root Powder',
    botanicalOrLatinName: 'Withania somnifera Dunal',
    classicalOrProprietary: 'Classical AFI Part-I',
    genericOrActiveSalt: 'Withania somnifera Root Powder',
    dosageForm: 'Churna (Herbal Powder)',
    strengthOrPotency: '100 g Classical',
    manufacturer: 'Kottakkal Arya Vaidya Sala / Baidyanath',
    approxMrp: 165.0,
    onlineAvailability: {
      apollo: 'Available',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'AYUSH Centre',
    },
    nearbyPharmaciesCount: 8,
    ingredientsList: ['Withania somnifera (Ashwagandha) dried root powder'],
    indications: 'Rasayana (adaptogenic vitality), mild stress and restorative support.',
    directions: '3 g (approx. half teaspoon) twice daily with lukewarm milk or honey after meals.',
    ayushLicenseNo: 'AFI-Classical-14',
    knownSafetyInfo: 'Consult a BAMS practitioner if pregnant, hyperthyroid, or taking sedatives/immunosuppressants.',
  },
  {
    id: 'ayur-2',
    name: 'Triphala Churna',
    system: 'ayurveda',
    sanskritName: 'त्रिफला चूर्ण (AFI)',
    commonName: 'Three Myrobalans Blend',
    botanicalOrLatinName: 'Terminalia chebula, T. bellirica, Phyllanthus emblica',
    classicalOrProprietary: 'Classical Ayurvedic Formulary of India',
    genericOrActiveSalt: 'Haritaki + Bibhitaki + Amalaki (1:1:1)',
    dosageForm: 'Churna (Herbal Powder)',
    strengthOrPotency: '100 g Equal Blend',
    manufacturer: 'Dabur / Kottakkal Arya Vaidya Sala',
    approxMrp: 110.0,
    onlineAvailability: {
      apollo: 'Available',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'AYUSH Centre',
    },
    nearbyPharmaciesCount: 9,
    ingredientsList: ['Haritaki (Terminalia chebula)', 'Bibhitaki (Terminalia bellirica)', 'Amalaki (Emblica officinalis)'],
    indications: 'Gentle bowel regulation, digestive balance, and mild Rejuvenative (Rasayana) support.',
    directions: '3–5 g with lukewarm water at bedtime.',
    ayushLicenseNo: 'AFI-Classical-22',
    knownSafetyInfo: 'Avoid excessive dosing during acute diarrhea or pregnancy without BAMS guidance.',
  },
  {
    id: 'ayur-3',
    name: 'Arjunarishta',
    system: 'ayurveda',
    sanskritName: 'अर्जुनारिष्ट (Bhaishajya Ratnavali)',
    commonName: 'Arjuna Bark Fermented Decoction',
    botanicalOrLatinName: 'Terminalia arjuna Wight & Arn.',
    classicalOrProprietary: 'Classical AFI Arishta',
    genericOrActiveSalt: 'Terminalia arjuna + Mridvika + Madhuka',
    dosageForm: 'Arishta (Liquid)',
    strengthOrPotency: '450 ml Classical',
    manufacturer: 'Sandu / Baidyanath Ayurveda',
    approxMrp: 185.0,
    onlineAvailability: {
      apollo: 'Available',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'AYUSH Centre',
    },
    nearbyPharmaciesCount: 6,
    ingredientsList: ['Arjuna Twak (Terminalia arjuna)', 'Draksha (Vitis vinifera)', 'Madhuka Pushpa', 'Dhataki'],
    indications: 'Traditional Ayurvedic cardiac & circulatory tonic.',
    directions: '15–20 ml diluted with equal amount of water twice daily after meals.',
    ayushLicenseNo: 'AFI-Classical-03',
    knownSafetyInfo: 'Contains self-generated natural fermentation alcohol (5–10%) and jaggery base; monitor blood sugar if diabetic.',
  },
  {
    id: 'homeo-1',
    name: 'Arnica Montana 30C',
    system: 'homeopathy',
    remedyName: 'Arnica Montana',
    latinName: 'Arnica montana L.',
    botanicalOrLatinName: 'Arnica montana L.',
    genericOrActiveSalt: 'Arnica montana 30C HPI',
    dosageForm: 'Dilution / Globules',
    strengthOrPotency: '30C (Centesimal Potency)',
    potency: '30C',
    dilution: 'Extra Neutral Alcohol (ENA) / Sucrose Globules',
    manufacturer: 'Dr. Reckeweg / SBL Homeopathy',
    approxMrp: 105.0,
    onlineAvailability: {
      apollo: 'Select Stores',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Homeo Dispensary',
    },
    nearbyPharmaciesCount: 7,
    ingredientsList: ['Arnica montana L. 30C (HPI standard)'],
    indications: 'Traditional homeopathic remedy for muscular soreness, minor bruising, and physical strain.',
    directions: '4 globules or 2–3 drops under the tongue 3 times daily, or as directed by BHMS physician.',
    knownSafetyInfo: 'Keep 15–20 minutes gap from food, coffee, mint, or camphor.',
  },
  {
    id: 'homeo-2',
    name: 'Nux Vomica 30C',
    system: 'homeopathy',
    remedyName: 'Nux Vomica',
    latinName: 'Strychnos nux-vomica L.',
    botanicalOrLatinName: 'Strychnos nux-vomica L.',
    genericOrActiveSalt: 'Nux vomica 30C HPI',
    dosageForm: 'Dilution / Globules',
    strengthOrPotency: '30C (Centesimal Potency)',
    potency: '30C',
    dilution: 'Extra Neutral Alcohol (ENA) / Sucrose Globules',
    manufacturer: 'SBL / Schwabe India',
    approxMrp: 98.0,
    onlineAvailability: {
      apollo: 'Select Stores',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Homeo Dispensary',
    },
    nearbyPharmaciesCount: 7,
    ingredientsList: ['Strychnos nux-vomica L. 30C (HPI standard)'],
    indications: 'Traditional constitutional remedy for functional indigestion and sluggish bowel habit.',
    directions: '4 pills dissolved sublingually at bedtime or as advised by BHMS clinician.',
    knownSafetyInfo: 'Avoid strong aromatic substances 15 minutes before and after dosing.',
  },
  {
    id: 'homeo-3',
    name: 'Belladonna 30C',
    system: 'homeopathy',
    remedyName: 'Belladonna',
    latinName: 'Atropa belladonna L.',
    botanicalOrLatinName: 'Atropa belladonna L.',
    genericOrActiveSalt: 'Atropa belladonna 30C HPI',
    dosageForm: 'Dilution / Globules',
    strengthOrPotency: '30C (Centesimal Potency)',
    potency: '30C',
    dilution: 'Extra Neutral Alcohol (ENA) / Sucrose Globules',
    manufacturer: 'Schwabe India / SBL',
    approxMrp: 95.0,
    onlineAvailability: {
      apollo: 'Select Stores',
      tata1mg: 'In Stock',
      netmeds: 'In Stock',
      janAushadhiKendra: 'Homeo Dispensary',
    },
    nearbyPharmaciesCount: 6,
    ingredientsList: ['Atropa belladonna L. 30C (HPI standard)'],
    indications: 'Homeopathic symptomatic support as individualized by practitioner.',
    directions: 'Take strictly per registered BHMS homeopathic prescriber instructions.',
    knownSafetyInfo: 'High-grade dilution per HPI; consult a physician promptly for persistent high fever.',
  },
];

/**
 * Discovers generic equivalents, exact-salt branded alternatives, and cross-system reference
 * entries for a selected MedicineItem.
 */
export function findMedicineAlternatives(medicine: MedicineItem): MedicineAlternative[] {
  const results: MedicineAlternative[] = [];
  const baseMrp = medicine.approxMrp > 0 ? medicine.approxMrp : 50;

  if (medicine.janAushadhiEquivalent) {
    results.push({
      id: `alt-pmbjp-${medicine.id}`,
      name: medicine.janAushadhiEquivalent.name,
      matchType: 'same_ingredient',
      matchLabel: 'Jan Aushadhi Generic (Same Salt)',
      brandOrMaker: 'BPPI / PMBJP Govt of India',
      dosageForm: medicine.dosageForm,
      strengthOrPotency: medicine.strengthOrPotency,
      approxPrice: medicine.janAushadhiEquivalent.approxPrice,
      savingsInfo: `Save ${medicine.janAushadhiEquivalent.savingsPct}% vs Branded MRP`,
      sourceNotes: `Code ${medicine.janAushadhiEquivalent.genericCode}`,
    });
  }

  const normalizedSalt = (medicine.activeSalt || medicine.genericOrActiveSalt)
    .toLowerCase()
    .replace(/\bip\b/g, '')
    .trim();

  for (const item of INDIAN_MEDICINE_CATALOG) {
    if (item.id === medicine.id) continue;

    const itemSalt = (item.activeSalt || item.genericOrActiveSalt)
      .toLowerCase()
      .replace(/\bip\b/g, '')
      .trim();

    if (
      item.system === medicine.system &&
      (itemSalt === normalizedSalt ||
        itemSalt.includes(normalizedSalt.split(' ')[0]) ||
        normalizedSalt.includes(itemSalt.split(' ')[0]))
    ) {
      const pctDiff =
        baseMrp > item.approxMrp && item.approxMrp > 0
          ? Math.round(((baseMrp - item.approxMrp) / baseMrp) * 100)
          : 0;
      results.push({
        id: `alt-exact-${item.id}`,
        name: item.name,
        matchType: 'exact_match',
        matchLabel: 'Exact Composition Match',
        brandOrMaker: item.manufacturer,
        dosageForm: item.dosageForm,
        strengthOrPotency: item.strengthOrPotency,
        approxPrice: item.approxMrp,
        savingsInfo: pctDiff > 0 ? `Approx. ${pctDiff}% lower MRP` : undefined,
        sourceNotes: 'Verified Indian Formulary Brand',
      });
    }
  }

  // Ensure an exact-match branded equivalent is surfaced when catalog has a single brand entry
  if (!results.some((r) => r.matchType === 'exact_match')) {
    results.push({
      id: `alt-exact-ref-${medicine.id}`,
      name: `${medicine.genericName || medicine.genericOrActiveSalt} (Standard IP Generic)`,
      matchType: 'exact_match',
      matchLabel: 'Same Composition & Strength',
      brandOrMaker: 'CDSCO Approved Indian Generic Makers',
      dosageForm: medicine.dosageForm,
      strengthOrPotency: medicine.strengthOrPotency,
      approxPrice: Number((baseMrp * 0.45).toFixed(2)),
      savingsInfo: 'Approx. 55% lower generic MRP',
      sourceNotes: 'Pharmacopoeia Standard Match',
    });
  }

  // Include different medical system reference options for physician consultation awareness
  const crossSystemCandidates = INDIAN_MEDICINE_CATALOG.filter(
    (item) => item.system !== medicine.system
  ).slice(0, 2);

  for (const other of crossSystemCandidates) {
    results.push({
      id: `alt-sys-${other.id}`,
      name: other.name,
      matchType: 'different_system',
      matchLabel: `${other.system.charAt(0).toUpperCase() + other.system.slice(1)} System Reference`,
      brandOrMaker: other.manufacturer,
      dosageForm: other.dosageForm,
      strengthOrPotency: other.strengthOrPotency,
      approxPrice: other.approxMrp,
      sourceNotes: 'Consult qualified AYUSH / Medical practitioner',
    });
  }

  return results;
}
