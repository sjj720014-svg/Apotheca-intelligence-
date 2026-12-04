import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ExternalLink,
  FlaskConical,
  Pill,
  Scale,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  ClinicalTrialItem,
  DrugComparisonResult,
  DrugMonograph,
  GeminiModelMode,
  ToxicologyProfile,
} from '../types/apotheca.ts';
import { safeExternalHref } from '../utils/safeUrl.ts';

interface ClinicalModulesViewProps {
  defaultDrugName?: string;
  initialSubTab?: ClinicalSubTab;
  modelMode: GeminiModelMode;
  authToken: string | null;
}

type ClinicalSubTab = 'monograph' | 'compare' | 'trials' | 'pkpd' | 'toxicology';

export function ClinicalModulesView({
  defaultDrugName,
  initialSubTab,
  modelMode,
  authToken,
}: ClinicalModulesViewProps) {
  const [subTab, setSubTab] = useState<ClinicalSubTab>(initialSubTab ?? 'monograph');

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Monograph state
  const [monographInput, setMonographInput] = useState(defaultDrugName || 'Apixaban');
  const [monographLoading, setMonographLoading] = useState(false);
  const [monographError, setMonographError] = useState<string | null>(null);
  const [monograph, setMonograph] = useState<DrugMonograph | null>(null);

  // Multi-drug comparison state
  const [compareDrugsInput, setCompareDrugsInput] = useState('Apixaban, Rivaroxaban, Warfarin');
  const [compareCondition, setCompareCondition] = useState('Atrial Fibrillation');
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<DrugComparisonResult | null>(null);

  // ClinicalTrials.gov Inspector state
  const [trialsQuery, setTrialsQuery] = useState(defaultDrugName || 'Semaglutide');
  const [trialsLoading, setTrialsLoading] = useState(false);
  const [trialsError, setTrialsError] = useState<string | null>(null);
  const [trialsList, setTrialsList] = useState<ClinicalTrialItem[]>([]);
  const [selectedTrial, setSelectedTrial] = useState<ClinicalTrialItem | null>(null);

  // PK/PD Lab state (One-compartment educational calculator)
  const [pkDoseMg, setPkDoseMg] = useState(100);
  const [pkBioavail, setPkBioavail] = useState(0.85);
  const [pkVdLiters, setPkVdLiters] = useState(35);
  const [pkHalfLifeH, setPkHalfLifeH] = useState(8);
  const [pkIntervalH, setPkIntervalH] = useState(12);
  const [pkDosesCount, setPkDosesCount] = useState(6);
  const [pdEmax, setPdEmax] = useState(100);
  const [pdEc50, setPdEc50] = useState(2.2);

  // Toxicology state
  const [toxInput, setToxInput] = useState(defaultDrugName || 'Acetaminophen');
  const [toxLoading, setToxLoading] = useState(false);
  const [toxError, setToxError] = useState<string | null>(null);
  const [toxProfile, setToxProfile] = useState<ToxicologyProfile | null>(null);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleLoadMonograph = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!monographInput.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setMonographLoading(true);
    setMonographError(null);
    try {
      const res = await fetch('/api/drugs/monograph', {
        method: 'POST',
        signal: controller.signal,
        headers: authHeaders,
        body: JSON.stringify({ drugName: monographInput.trim(), modelMode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Monograph generation failed');
      setMonograph(json.monograph);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setMonographError(err instanceof Error ? err.message : 'Monograph lookup failed');
      }
    } finally {
      abortRef.current = null;
      setMonographLoading(false);
    }
  };

  const handleCompareDrugs = async (e: React.FormEvent) => {
    e.preventDefault();
    const drugs = compareDrugsInput
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (drugs.length < 2) {
      setCompareError('Enter at least 2 medications separated by commas.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setCompareLoading(true);
    setCompareError(null);
    try {
      const res = await fetch('/api/drugs/compare', {
        method: 'POST',
        signal: controller.signal,
        headers: authHeaders,
        body: JSON.stringify({
          drugs,
          condition: compareCondition.trim(),
          modelMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Multi-drug comparison failed');
      setComparison(json.comparison);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setCompareError(err instanceof Error ? err.message : 'Comparison failed');
      }
    } finally {
      abortRef.current = null;
      setCompareLoading(false);
    }
  };

  const handleSearchTrials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trialsQuery.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setTrialsLoading(true);
    setTrialsError(null);
    try {
      const res = await fetch('/api/trials/search', {
        method: 'POST',
        signal: controller.signal,
        headers: authHeaders,
        body: JSON.stringify({ query: trialsQuery.trim(), maxResults: 12 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Trial search failed');
      setTrialsList(json.trials ?? []);
      setSelectedTrial(json.trials?.[0] ?? null);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setTrialsError(err instanceof Error ? err.message : 'Trial search failed');
      }
    } finally {
      abortRef.current = null;
      setTrialsLoading(false);
    }
  };

  const handleAnalyzeToxicology = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toxInput.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setToxLoading(true);
    setToxError(null);
    try {
      const res = await fetch('/api/toxicology/analyze', {
        method: 'POST',
        signal: controller.signal,
        headers: authHeaders,
        body: JSON.stringify({ substance: toxInput.trim(), modelMode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Toxicology analysis failed');
      setToxProfile(json.profile);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setToxError(err instanceof Error ? err.message : 'Toxicology lookup failed');
      }
    } finally {
      abortRef.current = null;
      setToxLoading(false);
    }
  };

  // --- PK/PD Deterministic Simulation ---
  const pkSim = useMemo(() => {
    const ke = Math.log(2) / Math.max(0.2, pkHalfLifeH);
    const cl = ke * Math.max(1, pkVdLiters);
    const totalHours = pkDosesCount * pkIntervalH + pkIntervalH;
    const steps = 96;
    const points: Array<{ t: number; c: number }> = [];
    let cMax = 0;

    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * totalHours;
      let conc = 0;
      for (let d = 0; d < pkDosesCount; d++) {
        const dt = t - d * pkIntervalH;
        if (dt >= 0) {
          conc += ((pkDoseMg * pkBioavail) / pkVdLiters) * Math.exp(-ke * dt);
        }
      }
      if (conc > cMax) cMax = conc;
      points.push({ t, c: conc });
    }

    const expTerm = Math.exp(-ke * pkIntervalH);
    const cMaxSs = ((pkDoseMg * pkBioavail) / pkVdLiters) / Math.max(0.0001, 1 - expTerm);
    const cMinSs = cMaxSs * expTerm;
    const cAvgSs = (pkDoseMg * pkBioavail) / (cl * pkIntervalH);
    const aucTau = (pkDoseMg * pkBioavail) / cl;

    const maxPlotY = Math.max(0.1, cMax * 1.12);
    const svgPath = points
      .map((pt, idx) => {
        const x = 44 + (pt.t / totalHours) * 440;
        const y = 176 - (pt.c / maxPlotY) * 146;
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');

    const pdCurve = Array.from({ length: 40 }, (_, i) => {
      const conc = (i / 39) * Math.max(10, pdEc50 * 5);
      const effect = (pdEmax * conc) / (pdEc50 + conc);
      const x = 44 + (i / 39) * 440;
      const y = 176 - (effect / Math.max(1, pdEmax)) * 146;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(' ');

    return { ke, cl, cMaxSs, cMinSs, cAvgSs, aucTau, totalHours, maxPlotY, svgPath, pdCurve };
  }, [pkDoseMg, pkBioavail, pkVdLiters, pkHalfLifeH, pkIntervalH, pkDosesCount, pdEmax, pdEc50]);

  return (
    <div className="space-y-6">
      {/* Sub-Navigation Ribbon */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#DCE3ED] bg-white p-2 dark:border-[#233552] dark:bg-[#15233A]">
        {(
          [
            ['monograph', 'Drug Monograph', Pill],
            ['compare', 'Multi-Drug Comparison', Scale],
            ['trials', 'ClinicalTrials.gov Inspector', Activity],
            ['pkpd', 'PK/PD Quantitative Lab', FlaskConical],
            ['toxicology', 'Toxicology Intelligence', ShieldAlert],
          ] as Array<[ClinicalSubTab, string, typeof Pill]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === id
                ? 'bg-[#247BFA] text-white'
                : 'text-[#4B5B73] hover:bg-[#EEF2F7] hover:text-[#101B2D] dark:text-[#CBD5E1] dark:hover:bg-[#1C2D4A] dark:hover:text-[#F5F7FA]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* 1. Drug Monograph */}
      {subTab === 'monograph' && (
        <div className="space-y-4">
          <form
            onSubmit={handleLoadMonograph}
            className="flex flex-col gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-5 sm:flex-row sm:items-end dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="flex-1">
              <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                Medication Name (OpenFDA + DailyMed + PubChem + PubMed Monograph)
              </label>
              <input
                type="text"
                value={monographInput}
                onChange={(e) => setMonographInput(e.target.value)}
                placeholder="e.g. Apixaban, Metformin, Osimertinib"
                className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={monographLoading}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#247BFA] px-5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                <span>{monographLoading ? 'Synthesizing Monograph...' : 'Generate Monograph'}</span>
              </button>
              {monographLoading && (
                <button
                  type="button"
                  aria-label="Cancel monograph lookup"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-3 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </form>

          {monographError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
              {monographError}
            </div>
          )}

          {monograph && (
            <div className="space-y-4 rounded-2xl border border-[#DCE3ED] bg-white p-6 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
                <div className="font-mono text-xs text-[#247BFA] dark:text-[#60A5FA]">
                  {monograph.pharmacologicalClass}
                </div>
                <h2 className="mt-1 font-display text-xl font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  {monograph.genericName}{' '}
                  {monograph.brandNames.length > 0 && (
                    <span className="text-sm font-normal text-[#6C7D96] dark:text-[#AAB5C4]">
                      ({monograph.brandNames.join(', ')})
                    </span>
                  )}
                </h2>
                <p className="mt-2 rounded-xl border border-[#F5C84C]/50 bg-[#F5C84C]/10 px-3 py-2 text-[11px] text-[#946800] dark:border-[#F5C84C]/30 dark:bg-[#F5C84C]/10 dark:text-[#F5C84C]">
                  {monograph.clinicalSafetyDisclaimer}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-2">
                <div className="space-y-1">
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">Indications</div>
                  <p className="leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {monograph.indications}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Mechanism of Action
                  </div>
                  <p className="leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {monograph.mechanismOfAction}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Pharmacodynamics & Dosage Summary
                  </div>
                  <p className="leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {monograph.pharmacodynamics} — {monograph.dosageAndAdministration}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Pharmacokinetics (ADME)
                  </div>
                  <ul className="space-y-1 text-[#4B5B73] dark:text-[#AAB5C4]">
                    <li>• Absorption: {monograph.pharmacokinetics.absorptionAndBioavailability}</li>
                    <li>• Distribution: {monograph.pharmacokinetics.distributionAndProteinBinding}</li>
                    <li>• Metabolism: {monograph.pharmacokinetics.metabolism}</li>
                    <li>• Elimination / t₁/₂: {monograph.pharmacokinetics.eliminationAndHalfLife}</li>
                  </ul>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t border-[#DCE3ED] pt-4 text-xs md:grid-cols-3 dark:border-[#233552]">
                <div>
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Adverse Drug Reactions
                  </div>
                  <ul className="mt-1.5 space-y-1 text-[#4B5B73] dark:text-[#AAB5C4]">
                    {monograph.adverseReactions.map((a, i) => (
                      <li key={i}>• {a}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-rose-700 dark:text-rose-400">
                    Contraindications & Warnings
                  </div>
                  <ul className="mt-1.5 space-y-1 text-[#4B5B73] dark:text-[#AAB5C4]">
                    {monograph.contraindications.map((c, i) => (
                      <li key={i}>• {c}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Drug Interactions & Alternatives
                  </div>
                  <ul className="mt-1.5 space-y-1 text-[#4B5B73] dark:text-[#AAB5C4]">
                    {monograph.drugInteractions.map((d, i) => (
                      <li key={i}>• {d}</li>
                    ))}
                    {monograph.therapeuticAlternatives.length > 0 && (
                      <li className="pt-1 font-medium text-[#247BFA] dark:text-[#60A5FA]">
                        Alternatives: {monograph.therapeuticAlternatives.join(', ')}
                      </li>
                    )}
                  </ul>
                </div>
              </div>

              <div className="border-t border-[#DCE3ED] pt-3 dark:border-[#233552]">
                <div className="text-[11px] font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Traceable Regulatory & Literature Citations
                </div>
                <div className="mt-1.5 flex flex-wrap gap-3">
                  {monograph.citations.map((c, i) => {
                    const href = safeExternalHref(c.url);
                    if (!href) return null;
                    return (
                      <a
                        key={i}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                      >
                        <span>{c.label}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Multi-Drug Comparison Engine */}
      {subTab === 'compare' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCompareDrugs}
            className="grid grid-cols-1 gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:grid-cols-12 lg:items-end dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="lg:col-span-6">
              <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                Medications to Compare (2–4 comma-separated)
              </label>
              <input
                type="text"
                value={compareDrugsInput}
                onChange={(e) => setCompareDrugsInput(e.target.value)}
                placeholder="e.g. Apixaban, Rivaroxaban, Warfarin"
                className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
              />
            </div>
            <div className="lg:col-span-4">
              <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                Clinical Indication Context
              </label>
              <input
                type="text"
                value={compareCondition}
                onChange={(e) => setCompareCondition(e.target.value)}
                placeholder="e.g. Non-valvular atrial fibrillation"
                className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
              />
            </div>
            <div className="flex items-center gap-1.5 lg:col-span-2">
              <button
                type="submit"
                disabled={compareLoading}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#247BFA] px-4 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
              >
                <Scale className="h-3.5 w-3.5" />
                <span>{compareLoading ? 'Comparing...' : 'Compare'}</span>
              </button>
              {compareLoading && (
                <button
                  type="button"
                  aria-label="Cancel drug comparison"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-2.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </form>

          {compareError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
              {compareError}
            </div>
          )}

          {comparison && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Comparative Pharmacology Synthesis — {comparison.conditionContext}
                </h3>
                <p className="mt-1.5 leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                  {comparison.comparativeSynthesis}
                </p>
                <p className="mt-2 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                  Limitations: {comparison.evidenceLimitations}
                </p>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                      <th className="w-44 px-4 py-3">Pharmacological Dimension</th>
                      {comparison.drugs.map((d) => (
                        <th key={d.name} className="px-4 py-3 text-[#101B2D] dark:text-[#F5F7FA]">
                          <div>{d.name}</div>
                          <div className="font-mono text-[10px] font-normal text-[#6C7D96] dark:text-[#AAB5C4]">
                            {d.pubchemCid ? `CID ${d.pubchemCid}` : d.pharmacologicalClass}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                    {(
                      [
                        ['Class', (d) => d.pharmacologicalClass],
                        ['Mechanism of Action', (d) => d.mechanismOfAction],
                        ['Indications', (d) => d.indications],
                        ['Bioavailability (F)', (d) => d.bioavailability],
                        ['Half-Life (t₁/₂)', (d) => d.halfLife],
                        ['Metabolism', (d) => d.metabolism],
                        ['Elimination', (d) => d.elimination],
                        ['Clinical Efficacy', (d) => d.clinicalEfficacySummary],
                        ['Adverse Effects', (d) => d.commonAdverseEffects],
                        ['Contraindications', (d) => d.contraindications],
                        ['Drug Interactions', (d) => d.keyInteractions],
                        ['Regulatory Status', (d) => d.regulatoryStatus],
                        ['Evidence Limitations', (d) => d.limitations],
                      ] as Array<[string, (d: DrugComparisonResult['drugs'][number]) => string]>
                    ).map(([label, getter]) => (
                      <tr key={label} className="align-top">
                        <td className="bg-[#F5F7FA]/70 px-4 py-2.5 font-semibold text-[#101B2D] dark:bg-[#0D1625]/70 dark:text-[#CBD5E1]">
                          {label}
                        </td>
                        {comparison.drugs.map((d) => (
                          <td
                            key={`${label}-${d.name}`}
                            className="px-4 py-2.5 leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]"
                          >
                            {getter(d)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. ClinicalTrials.gov v2 Dedicated Inspector */}
      {subTab === 'trials' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSearchTrials}
            className="flex flex-col gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-5 sm:flex-row sm:items-end dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="flex-1">
              <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                ClinicalTrials.gov API v2 Search (Condition, Drug, or NCT ID)
              </label>
              <input
                type="text"
                value={trialsQuery}
                onChange={(e) => setTrialsQuery(e.target.value)}
                placeholder="e.g. Semaglutide heart failure OR NCT04826393"
                className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
              />
            </div>
            <button
              type="submit"
              disabled={trialsLoading}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#247BFA] px-5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{trialsLoading ? 'Querying Registry...' : 'Search Trials'}</span>
            </button>
          </form>

          {trialsError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
              {trialsError}
            </div>
          )}

          {trialsList.length > 0 && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-2 lg:col-span-5">
                {trialsList.map((tr) => (
                  <button
                    key={tr.nctId}
                    type="button"
                    onClick={() => setSelectedTrial(tr)}
                    className={`w-full rounded-2xl border p-3.5 text-left text-xs transition-colors ${
                      selectedTrial?.nctId === tr.nctId
                        ? 'border-[#247BFA] bg-[#247BFA]/10 dark:border-[#247BFA] dark:bg-[#247BFA]/15'
                        : 'border-[#DCE3ED] bg-white hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#15233A] dark:hover:bg-[#1C2D4A]'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="font-semibold text-[#247BFA] dark:text-[#60A5FA]">
                        {tr.nctId}
                      </span>
                      <span className="text-[#6C7D96] dark:text-[#AAB5C4]">{tr.status}</span>
                    </div>
                    <div className="mt-1 line-clamp-2 font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                      {tr.title}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                      {tr.phases.join(', ') || tr.studyType} · N={tr.enrollment ?? 'N/A'} · Updated{' '}
                      {tr.lastUpdateDate}
                    </div>
                  </button>
                ))}
              </div>

              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-7 dark:border-[#233552] dark:bg-[#15233A]">
                {selectedTrial && (
                  <div className="space-y-4 text-xs">
                    <div className="flex items-start justify-between gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
                      <div>
                        <div className="font-mono text-xs text-[#247BFA] dark:text-[#60A5FA]">
                          {selectedTrial.nctId} · {selectedTrial.status} ·{' '}
                          {selectedTrial.hasResults ? 'Results Posted' : 'Awaiting/No Posted Results'}
                        </div>
                        <h3 className="mt-1 font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                          {selectedTrial.title}
                        </h3>
                      </div>
                      {safeExternalHref(selectedTrial.url) && (
                        <a
                          href={safeExternalHref(selectedTrial.url)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 font-mono text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                        >
                          <span>Registry</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3 font-mono text-[11px] text-[#4B5B73] dark:text-[#CBD5E1]">
                      <div>Sponsor: {selectedTrial.sponsor || 'Not specified'}</div>
                      <div>Enrollment: {selectedTrial.enrollment ?? 'N/A'}</div>
                      <div>Phases: {selectedTrial.phases.join(', ') || 'N/A'}</div>
                      <div>Interventions: {selectedTrial.interventions.join(', ') || 'N/A'}</div>
                    </div>

                    {selectedTrial.primaryOutcomes && selectedTrial.primaryOutcomes.length > 0 && (
                      <div>
                        <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          Primary Endpoints
                        </div>
                        <ul className="mt-1 space-y-1 text-[#4B5B73] dark:text-[#AAB5C4]">
                          {selectedTrial.primaryOutcomes.map((o, i) => (
                            <li key={i}>• {o}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {selectedTrial.eligibilityCriteria && (
                      <div>
                        <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          Eligibility Criteria Excerpt
                        </div>
                        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 font-mono text-[11px] text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#CBD5E1]">
                          {selectedTrial.eligibilityCriteria}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Interactive Educational PK/PD Quantitative Lab */}
      {subTab === 'pkpd' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#F5C84C]/50 bg-[#F5C84C]/10 px-4 py-3 text-xs text-[#946800] dark:border-[#F5C84C]/30 dark:bg-[#F5C84C]/10 dark:text-[#F5C84C]">
            Educational Quantitative Pharmacology Simulator: Computes deterministic 1-compartment parameters and Emax curves for academic exploration. Not a patient-specific clinical dosing tool.
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Parameter Control Column */}
            <div className="space-y-3 rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-4 dark:border-[#233552] dark:bg-[#15233A]">
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Compartmental PK & PD Parameters
              </h3>

              {(
                [
                  { label: 'Dose (mg)', val: pkDoseMg, setter: setPkDoseMg, min: 10, max: 1000, step: 10 },
                  { label: 'Bioavailability (F)', val: pkBioavail, setter: setPkBioavail, min: 0.1, max: 1, step: 0.05 },
                  { label: 'Volume of Distribution Vd (L)', val: pkVdLiters, setter: setPkVdLiters, min: 5, max: 200, step: 5 },
                  { label: 'Elimination Half-Life t₁/₂ (h)', val: pkHalfLifeH, setter: setPkHalfLifeH, min: 1, max: 48, step: 0.5 },
                  { label: 'Dosing Interval τ (h)', val: pkIntervalH, setter: setPkIntervalH, min: 4, max: 48, step: 2 },
                  { label: 'Number of Doses', val: pkDosesCount, setter: setPkDosesCount, min: 1, max: 12, step: 1 },
                  { label: 'Emax (%)', val: pdEmax, setter: setPdEmax, min: 20, max: 100, step: 5 },
                  { label: 'EC₅₀ (mg/L)', val: pdEc50, setter: setPdEc50, min: 0.2, max: 15, step: 0.2 },
                ] as const
              ).map((param) => (
                <div key={param.label} className="space-y-1 text-xs">
                  <div className="flex justify-between font-mono">
                    <span className="text-[#4B5B73] dark:text-[#CBD5E1]">{param.label}</span>
                    <span className="font-semibold tabular-nums text-[#247BFA] dark:text-[#60A5FA]">
                      {param.val}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={param.min}
                    max={param.max}
                    step={param.step}
                    value={param.val}
                    onChange={(e) => param.setter(Number(e.target.value))}
                    className="w-full accent-[#247BFA]"
                  />
                </div>
              ))}
            </div>

            {/* Simulation Output + SVG Charts */}
            <div className="space-y-4 lg:col-span-8">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ['CLEARANCE (CL)', `${pkSim.cl.toFixed(2)} L/h`],
                  ['Cmax,ss', `${pkSim.cMaxSs.toFixed(2)} mg/L`],
                  ['Cmin,ss', `${pkSim.cMinSs.toFixed(2)} mg/L`],
                  ['AUC(0-τ)', `${pkSim.aucTau.toFixed(1)} mg·h/L`],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    className="rounded-2xl border border-[#DCE3ED] bg-white p-3.5 dark:border-[#233552] dark:bg-[#15233A]"
                  >
                    <div className="font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">{label}</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                      {val}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="font-display text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Multi-Dose Plasma Concentration vs Time
                  </div>
                  <svg viewBox="0 0 510 205" className="mt-2 w-full">
                    <line x1="44" y1="20" x2="44" y2="176" stroke="#6C7D96" strokeWidth="1" />
                    <line x1="44" y1="176" x2="484" y2="176" stroke="#6C7D96" strokeWidth="1" />
                    <path d={pkSim.svgPath} fill="none" stroke="#247BFA" strokeWidth="2.4" />
                    <text x="12" y="30" fontSize="9" fill="#6C7D96" fontFamily="IBM Plex Mono">
                      {pkSim.maxPlotY.toFixed(1)}
                    </text>
                    <text x="12" y="176" fontSize="9" fill="#6C7D96" fontFamily="IBM Plex Mono">
                      0.0
                    </text>
                    <text x="440" y="194" fontSize="9" fill="#6C7D96" fontFamily="IBM Plex Mono">
                      {pkSim.totalHours}h
                    </text>
                  </svg>
                </div>

                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="font-display text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Pharmacodynamic Emax Dose-Response Curve
                  </div>
                  <svg viewBox="0 0 510 205" className="mt-2 w-full">
                    <line x1="44" y1="20" x2="44" y2="176" stroke="#6C7D96" strokeWidth="1" />
                    <line x1="44" y1="176" x2="484" y2="176" stroke="#6C7D96" strokeWidth="1" />
                    <path d={pkSim.pdCurve} fill="none" stroke="#20B78A" strokeWidth="2.4" />
                    <text x="10" y="30" fontSize="9" fill="#6C7D96" fontFamily="IBM Plex Mono">
                      {pdEmax}%
                    </text>
                    <text x="415" y="194" fontSize="9" fill="#6C7D96" fontFamily="IBM Plex Mono">
                      Conc (mg/L)
                    </text>
                  </svg>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. Toxicology Intelligence */}
      {subTab === 'toxicology' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAnalyzeToxicology}
            className="flex flex-col gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-5 sm:flex-row sm:items-end dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="flex-1">
              <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                Substance / Medication Toxicology & Overdose Reference
              </label>
              <input
                type="text"
                value={toxInput}
                onChange={(e) => setToxInput(e.target.value)}
                placeholder="e.g. Acetaminophen, Digoxin, Warfarin, Lithium"
                className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={toxLoading}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#247BFA] px-5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>{toxLoading ? 'Analyzing Safety Literature...' : 'Analyze Toxicology'}</span>
              </button>
              {toxLoading && (
                <button
                  type="button"
                  aria-label="Cancel toxicology analysis"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-3 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </form>

          {toxError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
              {toxError}
            </div>
          )}

          {toxProfile && (
            <div className="space-y-4 rounded-2xl border border-[#DCE3ED] bg-white p-6 text-xs dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{toxProfile.urgentClinicalNotice}</span>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Mechanism of Toxicity ({toxProfile.toxicityClassification})
                  </div>
                  <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {toxProfile.mechanismOfToxicity}
                  </p>
                </div>
                <div>
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Overdose Thresholds & Monitoring
                  </div>
                  <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {toxProfile.overdoseThresholdsAndMonitoring}
                  </p>
                </div>
              </div>

              <div>
                <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Organ-System Clinical Manifestations
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3">
                  {toxProfile.clinicalManifestations.map((cm, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#0D1625]"
                    >
                      <div className="flex items-center justify-between font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        <span>{cm.system}</span>
                        <span
                          className={
                            cm.severity === 'Life-Threatening'
                              ? 'text-rose-700 dark:text-rose-400'
                              : cm.severity === 'Severe'
                                ? 'text-[#946800] dark:text-[#F5C84C]'
                                : 'text-[#6C7D96] dark:text-[#AAB5C4]'
                          }
                        >
                          {cm.severity}
                        </span>
                      </div>
                      <p className="mt-1 text-[#4B5B73] dark:text-[#AAB5C4]">{cm.findings}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t border-[#DCE3ED] pt-4 md:grid-cols-2 dark:border-[#233552]">
                <div>
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Evidence-Based Management
                  </div>
                  <ul className="mt-1.5 space-y-1 text-[#4B5B73] dark:text-[#AAB5C4]">
                    {toxProfile.evidenceBasedManagement.map((m, i) => (
                      <li key={i}>• {m}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Antidotes & Specific Interventions
                  </div>
                  <div className="mt-1.5 space-y-2">
                    {toxProfile.antidotes.map((ant, i) => (
                      <div key={i} className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 dark:border-[#233552] dark:bg-[#0D1625]">
                        <div className="font-semibold text-[#247BFA] dark:text-[#60A5FA]">
                          {ant.name}
                        </div>
                        <p className="mt-0.5 text-[#4B5B73] dark:text-[#AAB5C4]">
                          {ant.indicationAndMechanism}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
