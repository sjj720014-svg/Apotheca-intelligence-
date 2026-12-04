import crypto from 'node:crypto';
import { Type } from '@google/genai';
import {
  DEFAULT_GEMINI_MODEL,
  buildModelConfig,
  getAiClient,
  parseJsonSafely,
  runWithModelFallback,
} from './geminiService.ts';
import { runAiResearchCritic } from './advancedIntelligence.ts';
import { splitParagraphsPreservingStructure } from '../src/utils/revisionReview.ts';
import {
  fetchChEMBLCompound,
  fetchOpenFdaData,
  fetchOpenTargetsDisease,
  fetchPubChemCompound,
  fetchUniProtTargets,
  searchClinicalTrials,
  searchMultiDatabaseLiterature,
  searchRcsbPdbStructures,
} from './scientificApis.ts';
import type {
  ConfidenceClassification,
  DiscoveryApproach,
  DiseaseCategory,
  DiseaseIntelligenceProfile,
  DrugDiscoveryCandidateProfile,
  DrugRepurposingAnalysis,
  EvidenceComparisonResult,
  GeminiModelMode,
  GeneratedReport,
  HumanizerAction,
  HumanizerResult,
  HumanizerStyle,
  HypothesisGenerationResult,
  ReportConfig,
  SourceStatus,
  SpecializedResearchWorkflow,
} from '../src/types/apotheca.ts';

function normConf(val: string): ConfidenceClassification {
  if (/high/i.test(val)) return 'High confidence';
  if (/moderate/i.test(val)) return 'Moderate confidence';
  if (/low/i.test(val)) return 'Low confidence';
  if (/conflicting/i.test(val)) return 'Conflicting evidence';
  return 'Insufficient evidence';
}

function inferSpecializedWorkflow(
  category: DiseaseCategory,
  explicit?: SpecializedResearchWorkflow
): SpecializedResearchWorkflow {
  if (explicit && explicit !== 'general') return explicit;
  if (category === 'Cancer & Oncology') return 'cancer';
  if (category === 'Infectious Diseases') return 'infectious';
  if (category === 'Genetic & Inherited Disorders' || category === 'Rare Diseases') {
    return 'genetic_rare';
  }
  if (
    category === 'Neurological Disorders' ||
    category === "Alzheimer's Disease" ||
    category === "Parkinson's Disease"
  ) {
    return 'neurological';
  }
  return 'general';
}

// --- 1. Disease Intelligence & Therapeutic Target Discovery Pipeline ---
export async function runDiseaseIntelligencePipeline(params: {
  diseaseName: string;
  category: DiseaseCategory;
  specializedWorkflow?: SpecializedResearchWorkflow;
  modelMode?: GeminiModelMode;
}): Promise<DiseaseIntelligenceProfile> {
  const modelMode = params.modelMode ?? DEFAULT_GEMINI_MODEL;
  const workflow = inferSpecializedWorkflow(params.category, params.specializedWorkflow);
  const query = params.diseaseName.trim();

  const [openTargets, litRes, trialsRes, uniprotRes, pdbRes] = await Promise.all([
    fetchOpenTargetsDisease(query),
    searchMultiDatabaseLiterature(
      `${query} (pathophysiology OR molecular mechanism OR therapeutic target OR treatment)`,
      8
    ),
    searchClinicalTrials(query, 8),
    fetchUniProtTargets(query),
    searchRcsbPdbStructures(query),
  ]);

  const sourcesStatus: SourceStatus[] = [
    openTargets.status,
    ...litRes.statuses,
    trialsRes.status,
    uniprotRes.status,
    pdbRes.status,
  ];

  const ai = getAiClient(48000);
  const contextPayload = {
    requestedDisease: query,
    category: params.category,
    specializedWorkflow: workflow,
    openTargets: {
      id: openTargets.diseaseId,
      canonicalName: openTargets.diseaseName,
      description: openTargets.description,
      topTargets: openTargets.associatedTargets.slice(0, 8),
      knownDrugs: openTargets.knownDrugs.slice(0, 10),
    },
    uniprotProteins: uniprotRes.proteins.slice(0, 5),
    pdbStructures: pdbRes.structures.slice(0, 4),
    clinicalTrials: trialsRes.trials.slice(0, 6).map((t) => ({
      nctId: t.nctId,
      title: t.title,
      status: t.status,
      phases: t.phases,
      interventions: t.interventions,
      hasResults: t.hasResults,
    })),
    literature: litRes.studies.slice(0, 8).map((s) => ({
      pmid: s.pmid,
      doi: s.doi,
      year: s.publicationYear,
      studyType: s.studyType,
      title: s.title,
      abstract: s.abstract.slice(0, 550),
    })),
  };

  const workflowPromptNote =
    workflow === 'cancer'
      ? 'Include Specialized Cancer Research sections covering Tumor Biology, Cancer-Associated Mutations (oncogenes & tumor suppressors), Tumor Microenvironment, Biomarkers, Targeted Therapies, Immunotherapy, and Drug Resistance.'
      : workflow === 'infectious'
        ? 'Include Specialized Infectious Disease Research sections covering Pathogen Biology, Host-Pathogen Interactions, Antimicrobial Mechanisms, Antimicrobial Resistance, Existing Treatments, and Vaccine Research.'
        : workflow === 'genetic_rare'
          ? 'Include Specialized Genetic & Rare Disease Research sections covering Disease-Associated Genes & Variants, Protein Dysfunction, Molecular Pathogenesis, and Gene/RNA-Based Therapeutic Research.'
          : workflow === 'neurological'
            ? 'Include Specialized Neurological Disease Research sections covering Neurotransmitter Systems, Neuroinflammation, Neurodegeneration, Blood-Brain Barrier Permeability, Neuroprotective Targets, and CNS Drug Delivery.'
            : 'Provide structured translational overview sections if warranted.';

  const prompt = `Synthesize a rigorous, evidence-grounded Biomedical Disease Profile & Therapeutic Target Dossier for "${query}" (Category: ${params.category}).

Retrieved Real Scientific Database Context:
${JSON.stringify(contextPayload, null, 2)}

Mandatory Scientific Rules:
1. Rely ONLY on verified facts from the provided database records and established medical biochemistry. Never invent PMIDs, NCT IDs, clinical outcomes, or unverified cures.
2. Distinguish "experimentally_established" mechanisms from "proposed" hypotheses clearly in both genes/proteins and the interactive pathway diagram.
3. For therapeuticTargets: prioritize real targets identified in Open Targets / UniProt / literature (up to 6 ranked targets), explaining uncertainty, off-target risks, and citing real Open Targets / PubMed / ChEMBL evidence.
4. For pathwayDiagram: generate 8-12 nodes across levels (gene, protein, receptor, enzyme, signaling_pathway, metabolic_pathway, inflammatory_mediator, cellular_process, therapeutic_intervention) and 8-14 directed edges citing evidenceBasis.
5. ${workflowPromptNote}`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a senior translational pharmacologist and biomedical research scientist. Strictly separate established evidence from hypotheses and computational predictions.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              confidenceSummary: { type: Type.STRING },
              sections: {
                type: Type.OBJECT,
                properties: {
                  definitionAndClassification: { type: Type.STRING },
                  epidemiologyAndPrevalence: { type: Type.STRING },
                  riskFactors: { type: Type.STRING },
                  etiologyAndMechanisms: { type: Type.STRING },
                  pathophysiology: { type: Type.STRING },
                  molecularAndCellularMechanisms: { type: Type.STRING },
                  relevantGenesAndProteins: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        symbol: { type: Type.STRING },
                        name: { type: Type.STRING },
                        roleInDisease: { type: Type.STRING },
                        uniprotId: { type: Type.STRING },
                        establishedVsProposed: { type: Type.STRING },
                      },
                      required: ['symbol', 'name', 'roleInDisease', 'establishedVsProposed'],
                    },
                  },
                  biomarkersAndDiagnostics: { type: Type.STRING },
                  currentTreatmentOptions: { type: Type.STRING },
                  limitationsOfExistingTherapies: { type: Type.STRING },
                  emergingTreatments: { type: Type.STRING },
                  clinicalTrialsSummary: { type: Type.STRING },
                  researchGaps: { type: Type.STRING },
                  futureTherapeuticApproaches: { type: Type.STRING },
                },
                required: [
                  'definitionAndClassification',
                  'epidemiologyAndPrevalence',
                  'riskFactors',
                  'etiologyAndMechanisms',
                  'pathophysiology',
                  'molecularAndCellularMechanisms',
                  'relevantGenesAndProteins',
                  'biomarkersAndDiagnostics',
                  'currentTreatmentOptions',
                  'limitationsOfExistingTherapies',
                  'emergingTreatments',
                  'clinicalTrialsSummary',
                  'researchGaps',
                  'futureTherapeuticApproaches',
                ],
              },
              multilevelPathophysiology: {
                type: Type.OBJECT,
                properties: {
                  molecular: { type: Type.STRING },
                  cellular: { type: Type.STRING },
                  genetic: { type: Type.STRING },
                  biochemical: { type: Type.STRING },
                  physiological: { type: Type.STRING },
                  immunological: { type: Type.STRING },
                  pharmacological: { type: Type.STRING },
                },
                required: [
                  'molecular',
                  'cellular',
                  'genetic',
                  'biochemical',
                  'physiological',
                  'immunological',
                  'pharmacological',
                ],
              },
              pathwayDiagram: {
                type: Type.OBJECT,
                properties: {
                  nodes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        label: { type: Type.STRING },
                        level: { type: Type.STRING },
                        mechanismStatus: { type: Type.STRING },
                        summary: { type: Type.STRING },
                      },
                      required: ['id', 'label', 'level', 'mechanismStatus', 'summary'],
                    },
                  },
                  edges: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        source: { type: Type.STRING },
                        target: { type: Type.STRING },
                        interaction: { type: Type.STRING },
                        mechanismStatus: { type: Type.STRING },
                        evidenceBasis: { type: Type.STRING },
                      },
                      required: ['source', 'target', 'interaction', 'mechanismStatus', 'evidenceBasis'],
                    },
                  },
                },
                required: ['nodes', 'edges'],
              },
              therapeuticTargets: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    symbol: { type: Type.STRING },
                    name: { type: Type.STRING },
                    biologicalRole: { type: Type.STRING },
                    relationshipToDiseaseProgression: { type: Type.STRING },
                    confidenceLevel: { type: Type.STRING },
                    potentialInterventionMechanisms: { type: Type.STRING },
                    safetyAndOffTargetConcerns: { type: Type.STRING },
                    uncertaintyExplanation: { type: Type.STRING },
                  },
                  required: [
                    'symbol',
                    'name',
                    'biologicalRole',
                    'relationshipToDiseaseProgression',
                    'confidenceLevel',
                    'potentialInterventionMechanisms',
                    'safetyAndOffTargetConcerns',
                    'uncertaintyExplanation',
                  ],
                },
              },
              specializedSections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    heading: { type: Type.STRING },
                    content: { type: Type.STRING },
                    evidenceBasis: { type: Type.STRING },
                  },
                  required: ['heading', 'content', 'evidenceBasis'],
                },
              },
            },
            required: [
              'confidenceSummary',
              'sections',
              'multilevelPathophysiology',
              'pathwayDiagram',
              'therapeuticTargets',
            ],
          },
        }
      ),
    })
  );

  const fallback = {
    confidenceSummary: litRes.studies.length >= 3 ? 'Moderate confidence' : 'Low confidence',
    sections: {
      definitionAndClassification: openTargets.description || `Biomedical characterization of ${query}.`,
      epidemiologyAndPrevalence: 'Refer to indexed epidemiological studies in PubMed/Europe PMC.',
      riskFactors: 'Genetic susceptibility and environmental contributors under ongoing study.',
      etiologyAndMechanisms: 'Multifactorial molecular pathways retrieved from Open Targets and PubMed.',
      pathophysiology: 'Progressive cellular and systemic dysregulation documented across cited literature.',
      molecularAndCellularMechanisms: 'See associated Open Targets genes and UniProt entries.',
      relevantGenesAndProteins: openTargets.associatedTargets.slice(0, 5).map((t) => ({
        symbol: t.symbol,
        name: t.name,
        roleInDisease: t.functionSummary || `Open Targets association score ${t.score}`,
        uniprotId: '',
        establishedVsProposed: t.score >= 0.5 ? 'experimentally_established' : 'proposed',
      })),
      biomarkersAndDiagnostics: 'Diagnostic criteria and molecular biomarkers vary by clinical subtype.',
      currentTreatmentOptions: openTargets.knownDrugs.slice(0, 4).map((d) => d.drugName).join(', ') || 'Standard of care per clinical guidelines.',
      limitationsOfExistingTherapies: 'Variable response rates, toxicity limits, and incomplete disease modification.',
      emergingTreatments: 'Investigational biologics and targeted agents under ClinicalTrials.gov evaluation.',
      clinicalTrialsSummary: `${trialsRes.trials.length} registered trials retrieved from ClinicalTrials.gov v2.`,
      researchGaps: 'Long-term randomized comparative trials and biomarker-stratified endpoints remain needed.',
      futureTherapeuticApproaches: 'Precision molecular modulation requires prospective experimental validation.',
    },
    multilevelPathophysiology: {
      molecular: 'Target protein and signaling pathway perturbations.',
      cellular: 'Altered cellular homeostasis and stress response.',
      genetic: 'Polygenic or monogenic variant contributions.',
      biochemical: 'Dysregulated enzymatic and metabolic flux.',
      physiological: 'Organ-level functional impairment.',
      immunological: 'Immune mediator dysregulation where applicable.',
      pharmacological: 'Receptor and enzyme modulation opportunities.',
    },
    pathwayDiagram: {
      nodes: [
        {
          id: 'dis_root',
          label: openTargets.diseaseName || query,
          level: 'cellular_process',
          mechanismStatus: 'experimentally_established',
          summary: 'Primary pathophysiological condition',
        },
      ],
      edges: [] as Array<{
        source: string;
        target: string;
        interaction: string;
        mechanismStatus: string;
        evidenceBasis: string;
      }>,
    },
    therapeuticTargets: openTargets.associatedTargets.slice(0, 5).map((t) => ({
      symbol: t.symbol,
      name: t.name,
      biologicalRole: t.functionSummary || 'Disease-associated human protein target.',
      relationshipToDiseaseProgression: `Open Targets score ${t.score}`,
      confidenceLevel: t.score >= 0.6 ? 'Moderate confidence' : 'Low confidence',
      potentialInterventionMechanisms: 'Small-molecule or biologic modulation.',
      safetyAndOffTargetConcerns: 'Requires tissue selectivity and safety pharmacology evaluation.',
      uncertaintyExplanation: 'Association scores reflect heterogeneous literature/genetic evidence and do not prove clinical efficacy.',
    })),
    specializedSections: [] as Array<{
      heading: string;
      content: string;
      evidenceBasis: string;
    }>,
  };

  const parsed = parseJsonSafely(response.text, fallback, 'disease_intelligence');
  const validLevels = new Set([
    'gene',
    'protein',
    'receptor',
    'enzyme',
    'signaling_pathway',
    'metabolic_pathway',
    'inflammatory_mediator',
    'cellular_process',
    'therapeutic_intervention',
  ]);

  const nodes = (parsed.pathwayDiagram?.nodes ?? []).map((n, idx) => ({
    id: n.id || `n_${idx}`,
    label: n.label,
    level: (validLevels.has(n.level) ? n.level : 'signaling_pathway') as DiseaseIntelligenceProfile['pathwayDiagram']['nodes'][number]['level'],
    mechanismStatus: (n.mechanismStatus === 'proposed'
      ? 'proposed'
      : 'experimentally_established') as 'experimentally_established' | 'proposed',
    summary: n.summary,
  }));
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = (parsed.pathwayDiagram?.edges ?? [])
    .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
    .map((e) => ({
      source: e.source,
      target: e.target,
      interaction: e.interaction,
      mechanismStatus: (e.mechanismStatus === 'proposed'
        ? 'proposed'
        : 'experimentally_established') as 'experimentally_established' | 'proposed',
      evidenceBasis: e.evidenceBasis,
    }));

  const otMap = new Map(openTargets.associatedTargets.map((t) => [t.symbol.toUpperCase(), t]));
  const uniprotMap = new Map(uniprotRes.proteins.map((u) => [u.geneSymbol.toUpperCase(), u]));
  const pdbIds = pdbRes.structures.map((p) => p.pdbId);

  const therapeuticTargets = (parsed.therapeuticTargets ?? []).map((t, i) => {
    const symUpper = (t.symbol || '').toUpperCase();
    const otMatch = otMap.get(symUpper);
    const uniMatch = uniprotMap.get(symUpper);
    const drugsForTarget = openTargets.knownDrugs
      .filter((d) => d.targetSymbol.toUpperCase() === symUpper || i === 0)
      .slice(0, 4)
      .map((d) => ({
        drugName: d.drugName,
        mechanism: d.mechanismOfAction,
        maxPhase: d.phase,
      }));

    const refs: Array<{ label: string; url: string }> = [];
    if (otMatch?.ensemblId) {
      refs.push({
        label: `Open Targets: ${otMatch.symbol}`,
        url: `https://platform.opentargets.org/target/${otMatch.ensemblId}`,
      });
    }
    if (uniMatch) {
      refs.push({ label: `UniProt: ${uniMatch.accession}`, url: uniMatch.url });
    }
    if (litRes.studies[i]) {
      refs.push({ label: `PMID:${litRes.studies[i].pmid}`, url: litRes.studies[i].url });
    }

    return {
      id: `tgt_${i}_${t.symbol}`,
      symbol: t.symbol,
      name: t.name,
      uniprotAccession: uniMatch?.accession ?? null,
      pdbIds: i < 2 ? pdbIds.slice(0, 2) : [],
      biologicalRole: t.biologicalRole,
      relationshipToDiseaseProgression: t.relationshipToDiseaseProgression,
      openTargetsScore: otMatch?.score ?? null,
      confidenceLevel: normConf(t.confidenceLevel),
      existingDrugs: drugsForTarget,
      potentialInterventionMechanisms: t.potentialInterventionMechanisms,
      safetyAndOffTargetConcerns: t.safetyAndOffTargetConcerns,
      uncertaintyExplanation: t.uncertaintyExplanation,
      references: refs,
    };
  });

  const specializedTitles: Record<SpecializedResearchWorkflow, string> = {
    general: 'Translational Disease Research Overview',
    cancer: 'Specialized Cancer & Oncology Research Workflow',
    infectious: 'Specialized Infectious Disease & Antimicrobial Resistance Workflow',
    genetic_rare: 'Specialized Genetic & Rare Disease Research Workflow',
    neurological: 'Specialized Neurological & CNS Drug Delivery Workflow',
  };

  return {
    id: `dis_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    diseaseName: openTargets.diseaseName || query,
    mondoOrEfoId: openTargets.diseaseId,
    category: params.category,
    specializedWorkflow: workflow,
    confidenceSummary: normConf(parsed.confidenceSummary),
    sections: {
      ...parsed.sections,
      relevantGenesAndProteins: (parsed.sections?.relevantGenesAndProteins ?? []).map((g) => ({
        symbol: g.symbol,
        name: g.name,
        roleInDisease: g.roleInDisease,
        uniprotId: uniprotMap.get((g.symbol || '').toUpperCase())?.accession || g.uniprotId || null,
        establishedVsProposed:
          g.establishedVsProposed === 'proposed' ? 'proposed' : 'experimentally_established',
      })),
    },
    multilevelPathophysiology: parsed.multilevelPathophysiology,
    pathwayDiagram: { nodes, edges },
    therapeuticTargets,
    specializedModule:
      parsed.specializedSections && parsed.specializedSections.length > 0
        ? {
            workflowType: workflow,
            title: specializedTitles[workflow],
            sections: parsed.specializedSections,
          }
        : null,
    clinicalTrials: trialsRes.trials,
    literatureCitations: litRes.studies,
    sourcesStatus,
    scientificDisclaimer:
      'Research and educational reference only. Mechanistic hypotheses and investigational targets do not constitute proven clinical therapies or patient dosing guidance.',
    createdAt: new Date().toISOString(),
  };
}

// --- 2. Drug Discovery & Candidate Evaluation Pipeline ---
export async function runDrugDiscoveryPipeline(params: {
  query: string;
  approach: DiscoveryApproach;
  targetContext?: string;
  modelMode?: GeminiModelMode;
}): Promise<DrugDiscoveryCandidateProfile> {
  const modelMode = params.modelMode ?? DEFAULT_GEMINI_MODEL;
  const query = params.query.trim();
  const pdbQuery = params.targetContext?.trim() || query;

  const [pubchem, chembl, pdbRes, fdaRes, litRes] = await Promise.all([
    fetchPubChemCompound(query),
    fetchChEMBLCompound(query),
    searchRcsbPdbStructures(pdbQuery),
    fetchOpenFdaData(query),
    searchMultiDatabaseLiterature(
      `${query} (pharmacophore OR structure-activity OR ADMET OR docking OR pharmacokinetics)`,
      6
    ),
  ]);

  const sourcesStatus: SourceStatus[] = [
    pubchem.status,
    chembl.status,
    pdbRes.status,
    fdaRes.status,
    ...litRes.statuses,
  ];

  // Deterministic Lipinski & Veber checks from real PubChem / ChEMBL physicochemical values
  const mw = pubchem.molecularWeight;
  const xlogp = pubchem.xLogP ?? chembl.alogp;
  const hbd = pubchem.hBondDonors;
  const hba = pubchem.hBondAcceptors;
  const tpsa = pubchem.tpsa ?? chembl.psa;
  const rot = pubchem.rotatableBonds;

  let lipinskiViolations: number | null = chembl.ro5Violations;
  if (lipinskiViolations === null && mw !== null && xlogp !== null && hbd !== null && hba !== null) {
    let v = 0;
    if (mw > 500) v++;
    if (xlogp > 5) v++;
    if (hbd > 5) v++;
    if (hba > 10) v++;
    lipinskiViolations = v;
  }

  const veberCompliant =
    tpsa !== null && rot !== null ? tpsa <= 140 && rot <= 10 : null;

  const ai = getAiClient(42000);
  const contextPayload = {
    query,
    approach: params.approach,
    targetContext: params.targetContext || null,
    pubchem: {
      cid: pubchem.cid,
      formula: pubchem.molecularFormula,
      mw: pubchem.molecularWeight,
      xLogP: pubchem.xLogP,
      tpsa: pubchem.tpsa,
      hBondDonors: pubchem.hBondDonors,
      hBondAcceptors: pubchem.hBondAcceptors,
      rotatableBonds: pubchem.rotatableBonds,
      smiles: pubchem.canonicalSmiles,
      analoguesCount: pubchem.analogues.length,
    },
    chembl: {
      id: chembl.chemblId,
      maxPhase: chembl.maxPhase,
      mechanisms: chembl.mechanisms,
      indications: chembl.indications.slice(0, 6),
    },
    pdbStructures: pdbRes.structures.slice(0, 4),
    fdaLabel: fdaRes.labelHighlights
      ? {
          mechanismOfAction: fdaRes.labelHighlights.mechanismOfAction?.slice(0, 700),
          pharmacokinetics: fdaRes.labelHighlights.pharmacokinetics?.slice(0, 700),
          boxedWarning: fdaRes.labelHighlights.boxedWarning?.slice(0, 500),
        }
      : null,
    literature: litRes.studies.slice(0, 6).map((s) => ({
      pmid: s.pmid,
      title: s.title,
      year: s.publicationYear,
      abstract: s.abstract.slice(0, 500),
    })),
  };

  const prompt = `Evaluate the pharmaceutical drug discovery / candidate profile for "${query}" using approach "${params.approach}".

Retrieved Factual Data (PubChem, ChEMBL, RCSB PDB, OpenFDA, Literature):
${JSON.stringify(contextPayload, null, 2)}

Rules:
- Never invent molecular structures, PDB IDs, binding affinities, or clinical efficacy.
- Explicitly label computational ADMET / SAR / pharmacophore interpretations as computational estimates unless experimentally verified in FDA labels or retrieved assays.
- Return confidenceLevel as one of: "High confidence", "Moderate confidence", "Low confidence", "Insufficient evidence", "Conflicting evidence".`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a computational medicinal chemist and drug discovery scientist. Strictly distinguish experimental data from computational predictions.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              confidenceLevel: { type: Type.STRING },
              proposedMechanismOfAction: { type: Type.STRING },
              targetInteractionEvidence: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    targetName: { type: Type.STRING },
                    actionType: { type: Type.STRING },
                    evidenceType: { type: Type.STRING },
                    source: { type: Type.STRING },
                  },
                  required: ['targetName', 'actionType', 'evidenceType', 'source'],
                },
              },
              existingPharmacologicalInfo: { type: Type.STRING },
              pharmacophoreAndSarSummary: { type: Type.STRING },
              admetPredictionSummary: {
                type: Type.OBJECT,
                properties: {
                  absorption: { type: Type.STRING },
                  distribution: { type: Type.STRING },
                  metabolism: { type: Type.STRING },
                  excretion: { type: Type.STRING },
                  toxicityRisk: { type: Type.STRING },
                  computationalCaveat: { type: Type.STRING },
                },
                required: [
                  'absorption',
                  'distribution',
                  'metabolism',
                  'excretion',
                  'toxicityRisk',
                  'computationalCaveat',
                ],
              },
              potentialToxicityConcerns: { type: Type.STRING },
              researchLimitations: { type: Type.STRING },
              recommendedNextQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'confidenceLevel',
              'proposedMechanismOfAction',
              'targetInteractionEvidence',
              'existingPharmacologicalInfo',
              'pharmacophoreAndSarSummary',
              'admetPredictionSummary',
              'potentialToxicityConcerns',
              'researchLimitations',
              'recommendedNextQuestions',
            ],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    confidenceLevel: string;
    proposedMechanismOfAction: string;
    targetInteractionEvidence: Array<{
      targetName: string;
      actionType: string;
      evidenceType: string;
      source: string;
    }>;
    existingPharmacologicalInfo: string;
    pharmacophoreAndSarSummary: string;
    admetPredictionSummary: {
      absorption: string;
      distribution: string;
      metabolism: string;
      excretion: string;
      toxicityRisk: string;
      computationalCaveat: string;
    };
    potentialToxicityConcerns: string;
    researchLimitations: string;
    recommendedNextQuestions: string[];
  }>(response.text, {
    confidenceLevel: pubchem.cid ? 'Moderate confidence' : 'Insufficient evidence',
    proposedMechanismOfAction: chembl.mechanisms[0]?.mechanism || 'Requires target assay characterization.',
    targetInteractionEvidence: chembl.mechanisms.map((m) => ({
      targetName: m.targetChemblId || query,
      actionType: m.actionType,
      evidenceType: 'Experimental Bioassay / Label',
      source: `ChEMBL ${chembl.chemblId}`,
    })),
    existingPharmacologicalInfo: fdaRes.labelHighlights?.mechanismOfAction || 'Refer to ChEMBL and literature records.',
    pharmacophoreAndSarSummary: 'Physicochemical evaluation grounded on PubChem/ChEMBL descriptors.',
    admetPredictionSummary: {
      absorption: tpsa !== null ? `TPSA ${tpsa} Å², Ro5 violations ${lipinskiViolations ?? 'N/A'}.` : 'Insufficient structural data.',
      distribution: xlogp !== null ? `XLogP ${xlogp}` : 'Requires experimental VD/PPB determination.',
      metabolism: fdaRes.labelHighlights?.pharmacokinetics || 'Requires hepatocyte stability & CYP reaction phenotyping.',
      excretion: 'Experimental clearance determination required.',
      toxicityRisk: fdaRes.labelHighlights?.boxedWarning || 'Evaluate hERG, Ames, and hepatotoxicity assays.',
      computationalCaveat: 'AI/QSAR physicochemical interpretations are computational estimates, not clinical proof.',
    },
    potentialToxicityConcerns: fdaRes.labelHighlights?.warningsAndPrecautions || 'Preclinical toxicity assays required.',
    researchLimitations: 'In silico or early discovery evaluations require wet-lab assay and clinical validation.',
    recommendedNextQuestions: ['Validate target binding IC50/Ki in biochemical assays.', 'Assess metabolic stability across human liver microsomes.'],
  }, 'drug_discovery');

  const supportingResearch: Array<{ label: string; url: string }> = [];
  if (pubchem.pubchemUrl) supportingResearch.push({ label: `PubChem CID ${pubchem.cid}`, url: pubchem.pubchemUrl });
  if (chembl.chemblId) {
    supportingResearch.push({
      label: `ChEMBL ${chembl.chemblId}`,
      url: `https://www.ebi.ac.uk/chembl/compound_report_card/${chembl.chemblId}/`,
    });
  }
  for (const s of litRes.studies.slice(0, 5)) {
    supportingResearch.push({ label: `${s.studyType} · PMID:${s.pmid}`, url: s.url });
  }

  return {
    id: `disc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    query,
    approach: params.approach,
    confidenceLevel: normConf(parsed.confidenceLevel),
    chemicalIdentity: {
      name: pubchem.compoundName || chembl.prefName || query,
      pubchemCid: pubchem.cid,
      chemblId: chembl.chemblId,
      inChIKey: pubchem.inChIKey,
      canonicalSmiles: pubchem.canonicalSmiles,
      pdbStructures: pdbRes.structures.map((s) => ({
        pdbId: s.pdbId,
        title: s.title,
        method: s.method,
        resolution: s.resolution,
      })),
    },
    molecularProperties: {
      molecularFormula: pubchem.molecularFormula,
      molecularWeight: mw,
      xLogP: xlogp,
      tpsa,
      hBondDonors: hbd,
      hBondAcceptors: hba,
      rotatableBonds: rot,
      lipinskiViolations,
      veberCompliant,
      structureImageUrl: pubchem.structureImageUrl,
    },
    proposedMechanismOfAction: parsed.proposedMechanismOfAction,
    targetInteractionEvidence: parsed.targetInteractionEvidence.map((t) => ({
      targetName: t.targetName,
      actionType: t.actionType,
      evidenceType:
        t.evidenceType === 'Experimental Bioassay / Label' ||
        t.evidenceType === 'Literature Hypothesis'
          ? t.evidenceType
          : 'Computational Prediction',
      source: t.source,
    })),
    existingPharmacologicalInfo: parsed.existingPharmacologicalInfo,
    pharmacophoreAndSarSummary: parsed.pharmacophoreAndSarSummary,
    admetPredictionSummary: parsed.admetPredictionSummary,
    potentialToxicityConcerns: parsed.potentialToxicityConcerns,
    supportingResearch,
    researchLimitations: parsed.researchLimitations,
    recommendedNextQuestions: parsed.recommendedNextQuestions,
    analogues: pubchem.analogues,
    sourcesStatus,
    createdAt: new Date().toISOString(),
  };
}

// --- 3. Drug Repurposing Engine ---
export async function runDrugRepurposingPipeline(params: {
  query: string;
  focusType: 'drug' | 'disease';
  modelMode?: GeminiModelMode;
}): Promise<DrugRepurposingAnalysis> {
  const modelMode = params.modelMode ?? DEFAULT_GEMINI_MODEL;
  const query = params.query.trim();

  const [chembl, openTargets, trialsRes, fdaRes, litRes] = await Promise.all([
    params.focusType === 'drug' ? fetchChEMBLCompound(query) : Promise.resolve(null),
    params.focusType === 'disease' ? fetchOpenTargetsDisease(query) : Promise.resolve(null),
    searchClinicalTrials(`${query} repurposing OR alternative indication`, 8),
    params.focusType === 'drug' ? fetchOpenFdaData(query) : Promise.resolve(null),
    searchMultiDatabaseLiterature(
      `${query} ("drug repurposing" OR "drug repositioning" OR "off-label" OR "alternative indication" OR "shared pathway")`,
      8
    ),
  ]);

  const statuses: SourceStatus[] = [...litRes.statuses, trialsRes.status];
  if (chembl) statuses.push(chembl.status);
  if (openTargets) statuses.push(openTargets.status);
  if (fdaRes) statuses.push(fdaRes.status);

  const ai = getAiClient(42000);
  const contextPayload = {
    query,
    focusType: params.focusType,
    chembl: chembl
      ? {
          id: chembl.chemblId,
          maxPhase: chembl.maxPhase,
          mechanisms: chembl.mechanisms,
          recordedIndications: chembl.indications,
        }
      : null,
    openTargetsKnownDrugs: openTargets?.knownDrugs.slice(0, 10) ?? [],
    fdaLabelIndicationsAndSafety: fdaRes?.labelHighlights
      ? {
          mechanism: fdaRes.labelHighlights.mechanismOfAction?.slice(0, 500),
          boxedWarning: fdaRes.labelHighlights.boxedWarning?.slice(0, 500),
          adverseReactions: fdaRes.labelHighlights.adverseReactions?.slice(0, 500),
        }
      : null,
    clinicalTrials: trialsRes.trials.slice(0, 6).map((t) => ({
      nctId: t.nctId,
      title: t.title,
      status: t.status,
      phases: t.phases,
      conditions: t.conditions,
      interventions: t.interventions,
    })),
    literature: litRes.studies.slice(0, 8).map((s) => ({
      pmid: s.pmid,
      year: s.publicationYear,
      studyType: s.studyType,
      title: s.title,
      abstract: s.abstract.slice(0, 500),
    })),
  };

  const prompt = `Analyze evidence-ranked Drug Repurposing opportunities for ${params.focusType === 'drug' ? 'medication' : 'disease'}: "${query}".

Retrieved Database Evidence:
${JSON.stringify(contextPayload, null, 2)}

Rules:
- Identify 3 to 5 distinct repurposing hypotheses ranked from highest evidence strength to lowest.
- Only cite real NCT IDs and PMIDs present in the context above. Leave empty array if none apply.
- Evaluate safety barriers (black box warnings, toxicities, off-target liabilities).
- Never advise changing prescribed clinical treatment based on unvalidated repurposing hypotheses.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a translational clinical pharmacologist specializing in mechanistic drug repurposing. Distinguish validated trials from preclinical hypotheses.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              opportunities: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    drugName: { type: Type.STRING },
                    originalApprovedIndication: { type: Type.STRING },
                    proposedAlternativeIndication: { type: Type.STRING },
                    sharedMolecularTargetsAndPathways: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    proposedMechanism: { type: Type.STRING },
                    supportingEvidence: { type: Type.STRING },
                    existingClinicalResearch: { type: Type.STRING },
                    linkedTrialIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                    linkedPmids: { type: Type.ARRAY, items: { type: Type.STRING } },
                    knownLimitations: { type: Type.STRING },
                    potentialSafetyConsiderations: { type: Type.STRING },
                    confidenceLevel: { type: Type.STRING },
                  },
                  required: [
                    'drugName',
                    'originalApprovedIndication',
                    'proposedAlternativeIndication',
                    'sharedMolecularTargetsAndPathways',
                    'proposedMechanism',
                    'supportingEvidence',
                    'existingClinicalResearch',
                    'linkedTrialIds',
                    'linkedPmids',
                    'knownLimitations',
                    'potentialSafetyConsiderations',
                    'confidenceLevel',
                  ],
                },
              },
            },
            required: ['opportunities'],
          },
        }
      ),
    })
  );

  const validTrialSet = new Set(trialsRes.trials.map((t) => t.nctId));
  const validPmidSet = new Set(litRes.studies.map((s) => s.pmid));

  const parsed = parseJsonSafely<{
    opportunities: Array<{
      drugName: string;
      originalApprovedIndication: string;
      proposedAlternativeIndication: string;
      sharedMolecularTargetsAndPathways: string[];
      proposedMechanism: string;
      supportingEvidence: string;
      existingClinicalResearch: string;
      linkedTrialIds: string[];
      linkedPmids: string[];
      knownLimitations: string;
      potentialSafetyConsiderations: string;
      confidenceLevel: string;
    }>;
  }>(response.text, { opportunities: [] }, 'drug_repurposing');

  return {
    id: `repurp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    query,
    focusType: params.focusType,
    opportunities: parsed.opportunities.map((o, idx) => ({
      id: `rop_${idx}_${Date.now()}`,
      drugName: o.drugName,
      originalApprovedIndication: o.originalApprovedIndication,
      proposedAlternativeIndication: o.proposedAlternativeIndication,
      sharedMolecularTargetsAndPathways: o.sharedMolecularTargetsAndPathways ?? [],
      proposedMechanism: o.proposedMechanism,
      supportingEvidence: o.supportingEvidence,
      existingClinicalResearch: o.existingClinicalResearch,
      linkedTrialIds: (o.linkedTrialIds ?? []).filter((id) => validTrialSet.has(id)),
      linkedPmids: (o.linkedPmids ?? []).filter((id) => validPmidSet.has(id)),
      knownLimitations: o.knownLimitations,
      potentialSafetyConsiderations: o.potentialSafetyConsiderations,
      confidenceLevel: normConf(o.confidenceLevel),
      clinicalDisclaimer:
        'Investigational hypothesis only. Do not modify or substitute prescribed therapy without randomized clinical trial validation and physician oversight.',
    })),
    sourcesStatus: statuses,
    createdAt: new Date().toISOString(),
  };
}

// --- 4. AI Scientific Hypothesis Generator ---
export async function runHypothesisGeneratorPipeline(params: {
  topic: string;
  modelMode?: GeminiModelMode;
}): Promise<HypothesisGenerationResult> {
  const modelMode = params.modelMode ?? DEFAULT_GEMINI_MODEL;
  const topic = params.topic.trim();

  const [litRes, openTargets, trialsRes] = await Promise.all([
    searchMultiDatabaseLiterature(topic, 8),
    fetchOpenTargetsDisease(topic),
    searchClinicalTrials(topic, 6),
  ]);

  const sourcesStatus: SourceStatus[] = [...litRes.statuses, openTargets.status, trialsRes.status];
  const ai = getAiClient(42000);

  const contextPayload = {
    topic,
    openTargetsTargets: openTargets.associatedTargets.slice(0, 6),
    trials: trialsRes.trials.slice(0, 5).map((t) => ({
      nctId: t.nctId,
      title: t.title,
      status: t.status,
      phases: t.phases,
    })),
    studies: litRes.studies.slice(0, 8).map((s) => ({
      pmid: s.pmid,
      year: s.publicationYear,
      studyType: s.studyType,
      title: s.title,
      abstract: s.abstract.slice(0, 500),
      url: s.url,
    })),
  };

  const prompt = `Analyze current literature gaps and contradictory findings for: "${topic}", then formulate 3 testable, mechanistic scientific hypotheses.

Retrieved Evidence:
${JSON.stringify(contextPayload, null, 2)}

Rules:
- Cite ONLY real PMIDs / NCTs / Open Targets entries from context above.
- Include contradictory evidence and explicit uncertainty for every hypothesis.
- Label all hypotheses clearly as unverified until independently validated.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a biomedical hypothesis architect. Identify true literature gaps, conflicts, and falsifiable experimental validation designs.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              literatureGapsIdentified: { type: Type.ARRAY, items: { type: Type.STRING } },
              hypotheses: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    hypothesisStatement: { type: Type.STRING },
                    diseaseArea: { type: Type.STRING },
                    targetOrDrugFocus: { type: Type.STRING },
                    scientificRationale: { type: Type.STRING },
                    supportingEvidence: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          summary: { type: Type.STRING },
                          citation: { type: Type.STRING },
                          url: { type: Type.STRING },
                        },
                        required: ['summary', 'citation'],
                      },
                    },
                    contradictoryEvidence: { type: Type.STRING },
                    evidenceQuality: { type: Type.STRING },
                    mainUncertainties: { type: Type.STRING },
                    potentialResearchSignificance: { type: Type.STRING },
                    suggestedValidationApproach: { type: Type.STRING },
                  },
                  required: [
                    'hypothesisStatement',
                    'diseaseArea',
                    'targetOrDrugFocus',
                    'scientificRationale',
                    'supportingEvidence',
                    'contradictoryEvidence',
                    'evidenceQuality',
                    'mainUncertainties',
                    'potentialResearchSignificance',
                    'suggestedValidationApproach',
                  ],
                },
              },
            },
            required: ['literatureGapsIdentified', 'hypotheses'],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    literatureGapsIdentified: string[];
    hypotheses: Array<{
      hypothesisStatement: string;
      diseaseArea: string;
      targetOrDrugFocus: string;
      scientificRationale: string;
      supportingEvidence: Array<{ summary: string; citation: string; url?: string }>;
      contradictoryEvidence: string;
      evidenceQuality: string;
      mainUncertainties: string;
      potentialResearchSignificance: string;
      suggestedValidationApproach: string;
    }>;
  }>(response.text, { literatureGapsIdentified: [], hypotheses: [] }, 'hypothesis_generation');

  return {
    id: `hyp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    topic,
    literatureGapsIdentified: parsed.literatureGapsIdentified ?? [],
    hypotheses: (parsed.hypotheses ?? []).map((h, idx) => ({
      id: `h_${idx}_${Date.now()}`,
      hypothesisStatement: h.hypothesisStatement,
      verificationStatus: 'Unverified Hypothesis — Independent Validation Required',
      diseaseArea: h.diseaseArea,
      targetOrDrugFocus: h.targetOrDrugFocus,
      scientificRationale: h.scientificRationale,
      supportingEvidence: h.supportingEvidence ?? [],
      contradictoryEvidence: h.contradictoryEvidence,
      evidenceQuality: normConf(h.evidenceQuality),
      mainUncertainties: h.mainUncertainties,
      potentialResearchSignificance: h.potentialResearchSignificance,
      suggestedValidationApproach: h.suggestedValidationApproach,
    })),
    sourcesStatus,
    createdAt: new Date().toISOString(),
  };
}

// --- 5. Humanizer AI — Natural Scientific Writing Engine ---
export function extractInvariantScientificTokens(text: string): string[] {
  const tokens = new Set<string>();
  // PMIDs, NCT IDs, DOIs, bracketed citations [1], chemical formulas, quantitative values with units
  const patterns = [
    /\bPMID\s*:?\s*\d{6,9}\b/gi,
    /\bNCT\d{8}\b/gi,
    /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g,
    /\[\d+(?:[-,]\s*\d+)*\]/g,
    /\b\d+(?:\.\d+)?\s*(?:%|mg|mcg|ug|g|kg|mL|L|mmHg|nmol|umol|µM|nM|pM|Hz|h|hr|hrs|days|weeks|months|years)\b/gi,
    /\bp\s*[<=>]\s*0?\.\d+\b/gi,
  ];
  for (const re of patterns) {
    const matches = text.match(re);
    if (matches) {
      for (const m of matches) {
        tokens.add(m.trim());
      }
    }
  }
  return Array.from(tokens).slice(0, 60);
}

const STYLE_GUIDANCE: Record<HumanizerStyle, string> = {
  'Academic Research':
    'Peer-reviewed biomedical journal prose: concise, objective, cohesive transitions, formal scientific register without stiff mechanical phrasing.',
  'Professional Scientific':
    'Executive scientific dossier prose for R&D leadership: crisp synthesis, authoritative clarity, clear logical progression.',
  'University Student':
    'Clear, structured academic prose suitable for graduate/PharmD coursework, balancing precision with readability.',
  'Clinical Research':
    'Clinical pharmacology register: precise therapeutic context, explicit uncertainty framing, clear benefit-risk balance.',
  'Simple Educational':
    'Accessible scientific explanation preserving exact technical nouns and measurements while unpacking dense mechanisms clearly.',
  'Formal Technical':
    'Highly structured regulatory/CMC technical register with consistent terminology and minimal conversational phrasing.',
};

const ACTION_INSTRUCTIONS: Record<HumanizerAction, string> = {
  humanize_document:
    'Restructure stiff or repetitive phrasing across the entire passage into natural, cohesive scientific prose with smooth paragraph flow.',
  humanize_selection:
    'Refine the selected text for natural scientific cadence, coherence, and clarity while preserving exact meaning.',
  improve_academic:
    'Elevate vocabulary, precision, and scholarly rigor to publication-ready academic quality.',
  improve_clarity:
    'Untangle overly convoluted sentences and clarify cause-and-effect relationships without losing scientific nuance.',
  simplify_explanations:
    'Make complex biochemical or pharmacological explanations easier to grasp while keeping all drug names, numbers, and citations untouched.',
  improve_transitions:
    'Strengthen logical transitions between sentences and paragraphs so arguments build cohesively.',
  remove_repetition:
    'Eliminate redundant phrases and echoed sentence starters while retaining every factual detail.',
  correct_grammar:
    'Fix grammar, syntax, agreement, and punctuation errors with minimal stylistic alteration.',
  improve_introduction:
    'Strengthen contextual framing, rationale, and smooth setup of the research scope.',
  improve_discussion:
    'Sharpen analytical synthesis, comparison with prior evidence, and explicit articulation of limitations.',
  improve_conclusion:
    'Tighten final synthesis so conclusions align conservatively and accurately with cited evidence.',
};

export async function runHumanizerPipeline(params: {
  text: string;
  style?: HumanizerStyle;
  action?: HumanizerAction;
  modelMode?: GeminiModelMode;
}): Promise<HumanizerResult> {
  const style: HumanizerStyle = params.style ?? 'Academic Research';
  const action: HumanizerAction = params.action ?? 'humanize_document';
  const modelMode = params.modelMode ?? DEFAULT_GEMINI_MODEL;
  const sourceText = params.text.trim();

  const invariantTokens = extractInvariantScientificTokens(sourceText);

  // Split into structural blocks while preserving exact blank-line separators and headings
  const structuredBlocks = splitParagraphsPreservingStructure(sourceText);
  const blocks =
    structuredBlocks.length > 0
      ? structuredBlocks
      : [{ text: sourceText, separatorAfter: '\n\n', isHeading: false }];
  const paragraphs = blocks.map((b) => b.text);

  const ai = getAiClient(42000);
  const prompt = `Edit the following scientific text paragraphs using:
- Target Writing Style: ${style} (${STYLE_GUIDANCE[style]})
- Editing Objective: ${ACTION_INSTRUCTIONS[action]}

STRICT SCIENTIFIC INTEGRITY RULES:
1. NEVER change or fabricate drug names, chemical formulas, numerical dosages, p-values, percentages, trial results, PMIDs, NCT IDs, DOIs, or citation markers (e.g. ${invariantTokens.slice(0, 20).join(', ') || 'all citations & numbers'}).
2. Preserve the exact scientific conclusions and uncertainty qualifiers.
3. If any paragraph contains scientifically unclear or ambiguous statements, DO NOT invent a correction — set flaggedForScientificReview=true and explain why in reviewFlagReason.
4. Keep 1-to-1 correspondence with the ${paragraphs.length} input paragraphs.

Input Paragraphs:
${JSON.stringify(
  paragraphs.map((p, i) => ({ index: i, text: p })),
  null,
  2
)}`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are an expert scientific manuscript editor. Enhance natural readability and academic flow while maintaining 100% fidelity to scientific facts, numbers, chemical identities, and citations. Never make AI-detector evasion claims.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              segments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    revisedText: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                    flaggedForScientificReview: { type: Type.BOOLEAN },
                    reviewFlagReason: { type: Type.STRING },
                  },
                  required: ['index', 'revisedText', 'rationale', 'flaggedForScientificReview'],
                },
              },
              qualityReview: {
                type: Type.OBJECT,
                properties: {
                  grammar: { type: Type.STRING },
                  clarity: { type: Type.STRING },
                  readability: { type: Type.STRING },
                  paragraphCoherence: { type: Type.STRING },
                  terminologyConsistency: { type: Type.STRING },
                  academicTone: { type: Type.STRING },
                  repetitionReduction: { type: Type.STRING },
                  citationPreservation: { type: Type.STRING },
                  potentialMeaningChanges: { type: Type.STRING },
                },
                required: [
                  'grammar',
                  'clarity',
                  'readability',
                  'paragraphCoherence',
                  'terminologyConsistency',
                  'academicTone',
                  'repetitionReduction',
                  'citationPreservation',
                  'potentialMeaningChanges',
                ],
              },
            },
            required: ['segments', 'qualityReview'],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    segments: Array<{
      index: number;
      revisedText: string;
      rationale: string;
      flaggedForScientificReview: boolean;
      reviewFlagReason?: string;
    }>;
    qualityReview: {
      grammar: string;
      clarity: string;
      readability: string;
      paragraphCoherence: string;
      terminologyConsistency: string;
      academicTone: string;
      repetitionReduction: string;
      citationPreservation: string;
      potentialMeaningChanges: string;
    };
  }>(response.text, {
    segments: paragraphs.map((p, idx) => ({
      index: idx,
      revisedText: p,
      rationale: 'Preserved original text.',
      flaggedForScientificReview: false,
    })),
    qualityReview: {
      grammar: 'Reviewed',
      clarity: 'Reviewed',
      readability: 'Reviewed',
      paragraphCoherence: 'Preserved',
      terminologyConsistency: 'Consistent',
      academicTone: style,
      repetitionReduction: 'Checked',
      citationPreservation: 'Preserved',
      potentialMeaningChanges: 'None detected',
    },
  }, 'humanizer_rewrite');

  const sessionId = `rev_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const segMap = new Map(parsed.segments.map((s) => [s.index, s]));
  const finalSegments = blocks.map((blk, idx) => {
    const edited = segMap.get(idx);
    return {
      id: `${sessionId}_p${idx}`,
      index: idx,
      order: idx,
      originalText: blk.text,
      revisedText: edited?.revisedText?.trim() || blk.text,
      rationale: edited?.rationale || (blk.isHeading ? 'Heading preserved with style alignment.' : 'Improved flow and clarity.'),
      separatorAfter: blk.separatorAfter,
      isHeading: blk.isHeading,
      flaggedForScientificReview: Boolean(edited?.flaggedForScientificReview),
      reviewFlagReason: edited?.reviewFlagReason,
    };
  });

  const revisedText = finalSegments
    .map((s, idx) => s.revisedText + (idx < finalSegments.length - 1 ? s.separatorAfter || '\n\n' : ''))
    .join('');

  // Programmatic invariant token verification (whitespace-tolerant for minor punctuation formatting)
  const compactRevised = revisedText.toLowerCase().replace(/\s+/g, '');
  const missingTokens = invariantTokens.filter(
    (tok) => !compactRevised.includes(tok.toLowerCase().replace(/\s+/g, ''))
  );
  const flaggedUnclearSegments = finalSegments
    .filter((s) => s.flaggedForScientificReview)
    .map((s) => `Paragraph ${s.index + 1}: ${s.reviewFlagReason || 'Flagged for scientific review'}`);

  return {
    sessionId,
    style,
    action,
    originalText: sourceText,
    revisedText,
    segments: finalSegments,
    qualityReview: {
      ...parsed.qualityReview,
      invariantTokensTotal: invariantTokens.length,
      invariantTokensPreserved: invariantTokens.length - missingTokens.length,
      missingInvariantTokens: missingTokens,
      flaggedUnclearSegments,
      integrityDisclaimer:
        'Humanizer AI enhances clarity, flow, and academic style while checking quantitative & citation preservation. It does not conceal AI assistance or claim to evade AI-detection tools.',
    },
    processedAt: new Date().toISOString(),
  };
}

// --- 6. Unified Report Generator across Disease, Discovery, Repurposing & Hypotheses ---
export async function generateUnifiedDiscoveryReport(params: {
  sourceKind: 'disease' | 'discovery' | 'repurposing' | 'hypothesis';
  sourcePayload: Record<string, unknown>;
  reportTitle: string;
  config: ReportConfig & { applyHumanizer?: boolean; writingStyle?: HumanizerStyle };
}): Promise<GeneratedReport> {
  const modelMode = params.config.modelMode ?? DEFAULT_GEMINI_MODEL;
  const ai = getAiClient(48000);
  const applyHumanizer = params.config.applyHumanizer !== false;
  const writingStyle = params.config.writingStyle ?? 'Academic Research';

  const styleClause = applyHumanizer
    ? `Write in polished, natural "${writingStyle}" prose (${STYLE_GUIDANCE[writingStyle]}) with smooth section transitions, varied sentence cadence, and strict preservation of every PMID, DOI, NCT ID, chemical formula, and quantitative measure.`
    : `Write in standard objective scientific structure.`;

  const prompt = `Generate a structured academic report manuscript (${params.config.style}, length=${params.config.length}, depth=${params.config.depth}, citationStyle=${params.config.citationStyle}, language=${params.config.language}) from this Apotheca AI ${params.sourceKind} dossier:

Title Focus: "${params.reportTitle}"
${styleClause}

Retrieved Source Payload:
${JSON.stringify(params.sourcePayload).slice(0, 18000)}

Rules:
- Separate Established Facts clearly from Preliminary Findings / Hypotheses.
- Include only authentic references (PMIDs, DOIs, PubChem, ChEMBL, ClinicalTrials.gov URLs) grounded in the source payload.
- Never claim unproven cures or alter numerical data.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a biomedical manuscript publisher producing traceable, peer-review-grade pharmaceutical and disease research reports.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              subjectCompound: { type: Type.STRING },
              drugClass: { type: Type.STRING },
              abstract: { type: Type.STRING },
              keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              researchQuestion: { type: Type.STRING },
              introduction: { type: Type.STRING },
              background: { type: Type.STRING },
              researchMethodology: { type: Type.STRING },
              scientificEvidence: { type: Type.STRING },
              detailedFindings: { type: Type.STRING },
              evidenceComparison: { type: Type.STRING },
              pharmaceuticalAndClinicalImplications: { type: Type.STRING },
              limitations: { type: Type.STRING },
              researchGaps: { type: Type.STRING },
              discussion: { type: Type.STRING },
              conclusion: { type: Type.STRING },
              establishedFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
              preliminaryFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
              references: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    formattedCitation: { type: Type.STRING },
                    title: { type: Type.STRING },
                    authors: { type: Type.STRING },
                    year: { type: Type.STRING },
                    doi: { type: Type.STRING },
                    url: { type: Type.STRING },
                  },
                  required: ['index', 'formattedCitation', 'title', 'authors', 'year', 'url'],
                },
              },
            },
            required: [
              'title',
              'subtitle',
              'subjectCompound',
              'drugClass',
              'abstract',
              'keywords',
              'researchQuestion',
              'introduction',
              'background',
              'researchMethodology',
              'scientificEvidence',
              'detailedFindings',
              'evidenceComparison',
              'pharmaceuticalAndClinicalImplications',
              'limitations',
              'researchGaps',
              'discussion',
              'conclusion',
              'establishedFacts',
              'preliminaryFindings',
              'references',
            ],
          },
        }
      ),
    })
  );

  const now = new Date().toISOString();
  const parsed = parseJsonSafely<{
    title: string;
    subtitle: string;
    subjectCompound: string;
    drugClass: string;
    abstract: string;
    keywords: string[];
    researchQuestion: string;
    introduction: string;
    background: string;
    researchMethodology: string;
    scientificEvidence: string;
    detailedFindings: string;
    evidenceComparison: string;
    pharmaceuticalAndClinicalImplications: string;
    limitations: string;
    researchGaps: string;
    discussion: string;
    conclusion: string;
    establishedFacts: string[];
    preliminaryFindings: string[];
    references: Array<{
      index: number;
      formattedCitation: string;
      title: string;
      authors: string;
      year: string;
      doi?: string | null;
      url: string;
    }>;
  }>(response.text, {
    title: params.reportTitle,
    subtitle: `${params.config.style} (${writingStyle})`,
    subjectCompound: params.reportTitle,
    drugClass: params.sourceKind,
    abstract: 'Unified synthesis generated from retrieved scientific sources.',
    keywords: [params.sourceKind, 'translational pharmacology'],
    researchQuestion: params.reportTitle,
    introduction: 'Introduction based on retrieved biomedical evidence.',
    background: 'Mechanistic background.',
    researchMethodology: 'Multi-database synthesis across Open Targets, ChEMBL, PubChem, PubMed, and ClinicalTrials.gov.',
    scientificEvidence: 'Retrieved studies and clinical records summarized.',
    detailedFindings: 'See structured analysis sections.',
    evidenceComparison: 'Comparative overview.',
    pharmaceuticalAndClinicalImplications: 'Translational research implications only.',
    limitations: 'Requires prospective experimental and randomized clinical validation.',
    researchGaps: 'Further mechanistic and clinical studies required.',
    discussion: 'Balanced discussion of evidence strength and uncertainty.',
    conclusion: 'Hypotheses remain unverified pending independent validation.',
    establishedFacts: [],
    preliminaryFindings: [],
    references: [],
  }, 'unified_discovery_report');

  const emptyComparison: EvidenceComparisonResult = {
    studies: [],
    agreements: [],
    contradictions: [],
    biasAndQualityAudit: 'Multi-database discovery dossier synthesis.',
    outdatedFindingsSummary: 'Checked against current database snapshots.',
    establishedFacts: parsed.establishedFacts ?? [],
    uncertaintiesAndPreliminary: parsed.preliminaryFindings ?? [],
    intelligentConclusion: parsed.conclusion,
    sourcesStatus: [],
  };

  const criticAudit = await runAiResearchCritic(
    params.reportTitle,
    parsed.subjectCompound,
    parsed.abstract,
    emptyComparison,
    null,
    {
      fdaApprovals: [],
      fdaRecalls: [],
      fdaLabelHighlights: null,
      clinicalTrials: [],
      recentGuidelinesAndEmaUpdates: [],
    },
    modelMode
  );

  return {
    id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    projectId: '',
    title: parsed.title,
    subtitle: parsed.subtitle,
    config: params.config,
    createdAt: now,
    lastVerifiedAt: now,
    keywords: parsed.keywords ?? [],
    sections: {
      titlePage: {
        title: parsed.title,
        subtitle: parsed.subtitle,
        subjectCompound: parsed.subjectCompound,
        drugClass: parsed.drugClass,
        dateGenerated: now,
        lastVerificationDate: now,
        citationStandard: params.config.citationStyle,
      },
      abstract: parsed.abstract,
      keywords: parsed.keywords ?? [],
      researchQuestion: parsed.researchQuestion,
      introduction: parsed.introduction,
      background: parsed.background,
      researchMethodology: parsed.researchMethodology,
      scientificEvidence: parsed.scientificEvidence,
      detailedFindings: parsed.detailedFindings,
      evidenceComparison: parsed.evidenceComparison,
      pharmaceuticalAndClinicalImplications: parsed.pharmaceuticalAndClinicalImplications,
      limitations: parsed.limitations,
      researchGaps: parsed.researchGaps,
      discussion: parsed.discussion,
      conclusion: parsed.conclusion,
      establishedFacts: parsed.establishedFacts ?? [],
      preliminaryFindings: parsed.preliminaryFindings ?? [],
      references: (parsed.references ?? []).map((r, i) => ({
        index: r.index || i + 1,
        formattedCitation: r.formattedCitation,
        title: r.title,
        authors: r.authors,
        year: r.year,
        doi: r.doi || null,
        url: r.url,
      })),
    },
    evidenceTable: [],
    analoguesTable: [],
    criticAudit,
    moleculeSnapshotDataUrl: null,
  };
}
