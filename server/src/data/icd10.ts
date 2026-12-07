/**
 * Common ICD-10-CM diagnosis codes for the problem list (F-056). The full code set (~74,000 codes) is public domain from CMS;
 * load it with `npm run icd10:import -- <cms-file.txt>` to replace this starter list.
 */
export const ICD10: [string, string][] = [
  ['I10', 'Essential (primary) hypertension'], ['I11.9', 'Hypertensive heart disease without heart failure'], ['I25.10', 'Atherosclerotic heart disease of native coronary artery without angina pectoris'],
  ['I48.91', 'Unspecified atrial fibrillation'], ['I50.9', 'Heart failure, unspecified'], ['I21.9', 'Acute myocardial infarction, unspecified'], ['I63.9', 'Cerebral infarction, unspecified'],
  ['I73.9', 'Peripheral vascular disease, unspecified'], ['I82.409', 'Acute embolism and thrombosis of unspecified deep veins of unspecified lower extremity'], ['I26.99', 'Other pulmonary embolism without acute cor pulmonale'],
  ['E11.9', 'Type 2 diabetes mellitus without complications'], ['E11.65', 'Type 2 diabetes mellitus with hyperglycemia'], ['E11.22', 'Type 2 diabetes mellitus with diabetic chronic kidney disease'],
  ['E11.40', 'Type 2 diabetes mellitus with diabetic neuropathy, unspecified'], ['E10.9', 'Type 1 diabetes mellitus without complications'], ['R73.03', 'Prediabetes'],
  ['E78.5', 'Hyperlipidemia, unspecified'], ['E78.00', 'Pure hypercholesterolemia, unspecified'], ['E03.9', 'Hypothyroidism, unspecified'], ['E05.90', 'Thyrotoxicosis, unspecified without thyrotoxic crisis'],
  ['E66.9', 'Obesity, unspecified'], ['E66.01', 'Morbid (severe) obesity due to excess calories'], ['E55.9', 'Vitamin D deficiency, unspecified'], ['E87.6', 'Hypokalemia'], ['E87.1', 'Hypo-osmolality and hyponatremia'],
  ['D64.9', 'Anemia, unspecified'], ['D50.9', 'Iron deficiency anemia, unspecified'],
  ['J45.909', 'Unspecified asthma, uncomplicated'], ['J45.901', 'Unspecified asthma with (acute) exacerbation'], ['J44.9', 'Chronic obstructive pulmonary disease, unspecified'],
  ['J44.1', 'Chronic obstructive pulmonary disease with (acute) exacerbation'], ['J18.9', 'Pneumonia, unspecified organism'], ['J06.9', 'Acute upper respiratory infection, unspecified'],
  ['J02.9', 'Acute pharyngitis, unspecified'], ['J02.0', 'Streptococcal pharyngitis'], ['J01.90', 'Acute sinusitis, unspecified'], ['J20.9', 'Acute bronchitis, unspecified'],
  ['J30.9', 'Allergic rhinitis, unspecified'], ['J96.00', 'Acute respiratory failure, unspecified whether with hypoxia or hypercapnia'], ['U07.1', 'COVID-19'], ['J10.1', 'Influenza due to other identified influenza virus with other respiratory manifestations'],
  ['G47.33', 'Obstructive sleep apnea (adult) (pediatric)'], ['G43.909', 'Migraine, unspecified, not intractable, without status migrainosus'], ['G40.909', 'Epilepsy, unspecified, not intractable, without status epilepticus'],
  ['G20', "Parkinson's disease"], ['G30.9', "Alzheimer's disease, unspecified"], ['F03.90', 'Unspecified dementia without behavioral disturbance'], ['G62.9', 'Polyneuropathy, unspecified'],
  ['R51.9', 'Headache, unspecified'], ['R42', 'Dizziness and giddiness'], ['R55', 'Syncope and collapse'],
  ['F32.9', 'Major depressive disorder, single episode, unspecified'], ['F33.1', 'Major depressive disorder, recurrent, moderate'], ['F41.1', 'Generalized anxiety disorder'], ['F41.9', 'Anxiety disorder, unspecified'],
  ['F43.10', 'Post-traumatic stress disorder, unspecified'], ['F31.9', 'Bipolar disorder, unspecified'], ['F20.9', 'Schizophrenia, unspecified'], ['F90.9', 'Attention-deficit hyperactivity disorder, unspecified type'],
  ['F10.20', 'Alcohol dependence, uncomplicated'], ['F11.20', 'Opioid dependence, uncomplicated'], ['F17.210', 'Nicotine dependence, cigarettes, uncomplicated'], ['G47.00', 'Insomnia, unspecified'],
  ['K21.9', 'Gastro-esophageal reflux disease without esophagitis'], ['K29.70', 'Gastritis, unspecified, without bleeding'], ['K59.00', 'Constipation, unspecified'], ['K58.9', 'Irritable bowel syndrome without diarrhea'],
  ['K35.80', 'Unspecified acute appendicitis'], ['K80.20', 'Calculus of gallbladder without cholecystitis without obstruction'], ['K76.0', 'Fatty (change of) liver, not elsewhere classified'], ['K92.2', 'Gastrointestinal hemorrhage, unspecified'],
  ['A09', 'Infectious gastroenteritis and colitis, unspecified'], ['R10.9', 'Unspecified abdominal pain'], ['R11.2', 'Nausea with vomiting, unspecified'], ['R19.7', 'Diarrhea, unspecified'],
  ['N18.3', 'Chronic kidney disease, stage 3 (moderate)'], ['N18.9', 'Chronic kidney disease, unspecified'], ['N17.9', 'Acute kidney failure, unspecified'], ['N39.0', 'Urinary tract infection, site not specified'],
  ['N20.0', 'Calculus of kidney'], ['N40.0', 'Benign prostatic hyperplasia without lower urinary tract symptoms'], ['N95.1', 'Menopausal and female climacteric states'],
  ['M54.50', 'Low back pain, unspecified'], ['M54.2', 'Cervicalgia'], ['M17.9', 'Osteoarthritis of knee, unspecified'], ['M19.90', 'Unspecified osteoarthritis, unspecified site'],
  ['M06.9', 'Rheumatoid arthritis, unspecified'], ['M10.9', 'Gout, unspecified'], ['M81.0', 'Age-related osteoporosis without current pathological fracture'], ['M79.7', 'Fibromyalgia'], ['M25.511', 'Pain in right shoulder'],
  ['S82.90XA', 'Unspecified fracture of unspecified lower leg, initial encounter'], ['S52.90XA', 'Unspecified fracture of unspecified forearm, initial encounter'], ['S06.0X0A', 'Concussion without loss of consciousness, initial encounter'],
  ['S93.401A', 'Sprain of unspecified ligament of right ankle, initial encounter'], ['T78.40XA', 'Allergy, unspecified, initial encounter'], ['T78.2XXA', 'Anaphylactic shock, unspecified, initial encounter'],
  ['L03.90', 'Cellulitis, unspecified'], ['L30.9', 'Dermatitis, unspecified'], ['L40.9', 'Psoriasis, unspecified'], ['B35.1', 'Tinea unguium'], ['B02.9', 'Zoster without complications'],
  ['A41.9', 'Sepsis, unspecified organism'], ['B20', 'Human immunodeficiency virus [HIV] disease'], ['B18.2', 'Chronic viral hepatitis C'], ['A15.0', 'Tuberculosis of lung'],
  ['C34.90', 'Malignant neoplasm of unspecified part of unspecified bronchus or lung'], ['C50.919', 'Malignant neoplasm of unspecified site of unspecified female breast'], ['C61', 'Malignant neoplasm of prostate'], ['C18.9', 'Malignant neoplasm of colon, unspecified'],
  ['O80', 'Encounter for full-term uncomplicated delivery'], ['Z34.90', 'Encounter for supervision of normal pregnancy, unspecified, unspecified trimester'], ['O24.419', 'Gestational diabetes mellitus in pregnancy, unspecified control'],
  ['R50.9', 'Fever, unspecified'], ['R05.9', 'Cough, unspecified'], ['R06.02', 'Shortness of breath'], ['R07.9', 'Chest pain, unspecified'], ['R53.83', 'Other fatigue'], ['R63.4', 'Abnormal weight loss'],
  ['H10.9', 'Unspecified conjunctivitis'], ['H66.90', 'Otitis media, unspecified, unspecified ear'], ['H40.9', 'Unspecified glaucoma'], ['H25.9', 'Unspecified age-related cataract'], ['H91.90', 'Unspecified hearing loss, unspecified ear'],
  ['Z00.00', 'Encounter for general adult medical examination without abnormal findings'], ['Z00.129', 'Encounter for routine child health examination without abnormal findings'],
  ['Z23', 'Encounter for immunization'], ['Z79.01', 'Long term (current) use of anticoagulants'], ['Z79.4', 'Long term (current) use of insulin'], ['Z95.1', 'Presence of aortocoronary bypass graft'],
  ['Z87.891', 'Personal history of nicotine dependence'], ['Z86.73', 'Personal history of TIA and cerebral infarction without residual deficits'], ['Z91.010', 'Allergy to peanuts'], ['Z88.0', 'Allergy status to penicillin'],
  ['P07.30', 'Preterm newborn, unspecified weeks of gestation'], ['R62.51', 'Failure to thrive (child)'], ['E44.0', 'Moderate protein-calorie malnutrition'],
];

/** CDC CVX vaccine codes for immunizations (F-053). */
export const CVX: [string, string][] = [
  ['08', 'Hep B, adolescent or pediatric'], ['20', 'DTaP'], ['115', 'Tdap'], ['10', 'IPV (polio)'], ['03', 'MMR'], ['21', 'Varicella'], ['133', 'Pneumococcal conjugate PCV13'],
  ['215', 'Pneumococcal conjugate PCV15'], ['216', 'Pneumococcal conjugate PCV20'], ['33', 'Pneumococcal polysaccharide PPV23'], ['49', 'Hib (PRP-OMP)'], ['116', 'Rotavirus, pentavalent'],
  ['83', 'Hep A, pediatric/adolescent'], ['165', 'HPV9'], ['114', 'Meningococcal MCV4P'], ['187', 'Zoster recombinant (Shingrix)'], ['150', 'Influenza, injectable, quadrivalent, preservative free'],
  ['208', 'COVID-19, mRNA (Pfizer-BioNTech)'], ['207', 'COVID-19, mRNA (Moderna)'], ['303', 'RSV, bivalent, protein subunit (Abrysvo)'], ['113', 'Td (adult)'],
];
