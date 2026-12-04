import { useEffect, useRef, useState } from 'react';
import {
  Atom,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Search,
  X,
} from 'lucide-react';
import type { DrugStructureData, GeminiModelMode } from '../types/apotheca.ts';
import { Molecule3DViewport } from './Molecule3DViewport.tsx';
import { safeExternalHref, safeImageSrc } from '../utils/safeUrl.ts';

interface DrugStructureViewProps {
  structure: DrugStructureData | null;
  modelMode: GeminiModelMode;
  authToken?: string | null;
  onStructureLoaded?: (data: DrugStructureData) => void;
  onSnapshotCaptured?: (dataUrl: string) => void;
}

type ChemSectionTab = 'sar' | 'spr' | 'metabolism' | 'delivery' | 'analogues';

export function DrugStructureView({
  structure,
  modelMode,
  authToken,
  onStructureLoaded,
  onSnapshotCaptured,
}: DrugStructureViewProps) {
  const [compoundInput, setCompoundInput] = useState(structure?.compoundName || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localStructure, setLocalStructure] = useState<DrugStructureData | null>(null);
  const [chemTab, setChemTab] = useState<ChemSectionTab>('sar');

  // Scientific Illustration (gemini-3.1-flash-lite-image default, 2K/4K via Nano Banana 2.1 / Gemini 3 Pro Image)
  const [imgPrompt, setImgPrompt] = useState('');
  const [imageSize, setImageSize] = useState<'1K' | '2K' | '4K'>('1K');
  const [imgAspect, setImgAspect] = useState<'16:9' | '4:3' | '1:1'>('16:9');
  const [imgLoading, setImgLoading] = useState(false);
  const [imgError, setImgError] = useState<string | null>(null);
  const [generatedImg, setGeneratedImg] = useState<{ url: string; caption: string; modelUsed?: string } | null>(null);

  // Mechanism Video (gemini-omni-1.2-flash via Interactions API)
  const [vidPrompt, setVidPrompt] = useState('');
  const [vidAspect, setVidAspect] = useState<'16:9' | '9:16'>('16:9');
  const [vidLoading, setVidLoading] = useState(false);
  const [vidError, setVidError] = useState<string | null>(null);
  const [generatedVid, setGeneratedVid] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setLocalStructure(null);
    setError(null);
    setImgError(null);
    setVidError(null);
    setGeneratedImg(null);
    setGeneratedVid(null);
    setImgPrompt('');
    setVidPrompt('');
    setCompoundInput(structure?.compoundName || '');
  }, [structure]);

  const active = localStructure ?? structure;

  const handleAnalyzeCompound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compoundInput.trim()) {
      setError('Enter a compound or medication name for PubChem structure lookup.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/structure/analyze', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ compoundName: compoundInput.trim(), modelMode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Structure lookup failed');
      setLocalStructure(json.structure);
      onStructureLoaded?.(json.structure);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Failed to retrieve chemical structure');
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  const handleGenerateIllustration = async () => {
    const promptText =
      imgPrompt.trim() ||
      (active
        ? `Molecular mechanism of action and receptor binding schematic for ${active.compoundName} (${active.molecularFormula || ''}), highlighting active pharmacophore interactions`
        : '');
    if (!promptText) {
      setImgError('Enter a scientific illustration prompt.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setImgLoading(true);
    setImgError(null);
    try {
      const res = await fetch('/api/media/image', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: promptText,
          imageSize,
          aspectRatio: imgAspect,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Image generation failed');
      setGeneratedImg({ url: json.imageUrl, caption: json.caption, modelUsed: json.modelUsed });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setImgError(err instanceof Error ? err.message : 'Image generation failed');
      }
    } finally {
      abortRef.current = null;
      setImgLoading(false);
    }
  };

  const handleGenerateVideo = async () => {
    const promptText =
      vidPrompt.trim() ||
      (active
        ? `3D cellular pharmacology animation showing ${active.compoundName} binding to its target receptor and initiating downstream signal transduction`
        : '');
    if (!promptText) {
      setVidError('Enter a mechanism animation prompt.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setVidLoading(true);
    setVidError(null);
    try {
      const res = await fetch('/api/media/video', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: promptText,
          aspectRatio: vidAspect,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Video generation failed');
      setGeneratedVid(json.videoDataUrl);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setVidError(err instanceof Error ? err.message : 'Video generation failed');
      }
    } finally {
      abortRef.current = null;
      setVidLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Compound Lookup Bar */}
      <form
        onSubmit={handleAnalyzeCompound}
        className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <label
              htmlFor="chem-lookup"
              className="block text-xs font-semibold tracking-wide text-[#4B5B73] dark:text-[#CBD5E1]"
            >
              PubChem Chemical Structure & Medicinal Chemistry Lookup
            </label>
            <input
              id="chem-lookup"
              type="text"
              value={compoundInput}
              onChange={(e) => setCompoundInput(e.target.value)}
              placeholder="e.g. Atorvastatin, Metformin, Apixaban, Osimertinib, Remdesivir"
              className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#247BFA] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <Search className="h-4 w-4" />
              <span>{loading ? 'Querying PubChem...' : 'Analyze Structure'}</span>
            </button>
            {loading && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {error}
          </div>
        )}
      </form>

      {!active ? (
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-10 text-center dark:border-[#233552] dark:bg-[#15233A]">
          <Atom className="mx-auto h-9 w-9 text-[#6C7D96] dark:text-[#AAB5C4]" />
          <h3 className="mt-3 font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
            Drug Structure Intelligence & 3D Molecular Studio
          </h3>
          <p className="mx-auto mt-1.5 max-w-xl text-sm text-[#4B5B73] dark:text-[#AAB5C4]">
            Enter a small-molecule medication above or launch a unified research project to inspect verified PubChem 3D coordinates, physicochemical descriptors, functional groups, SAR/SPR, metabolism, and structural analogues.
          </p>
        </div>
      ) : (
        <>
          {/* Verified Physicochemical Telemetry Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {[
              { label: 'Formula', value: active.molecularFormula || 'N/A', unit: '' },
              {
                label: 'Molecular Weight',
                value: active.molecularWeight != null ? active.molecularWeight.toFixed(2) : 'N/A',
                unit: 'g/mol',
              },
              {
                label: 'Lipophilicity (XLogP3)',
                value: active.xLogP != null ? active.xLogP.toFixed(2) : 'N/A',
                unit: '',
              },
              {
                label: 'Polar Surface (TPSA)',
                value: active.tpsa != null ? active.tpsa.toFixed(1) : 'N/A',
                unit: 'Å²',
              },
              {
                label: 'H-Bond D / A',
                value:
                  active.hBondDonors != null && active.hBondAcceptors != null
                    ? `${active.hBondDonors} / ${active.hBondAcceptors}`
                    : 'N/A',
                unit: '',
              },
              {
                label: 'Rotatable Bonds',
                value: active.rotatableBonds != null ? String(active.rotatableBonds) : 'N/A',
                unit: '',
              },
            ].map((m) => (
              <div
                key={m.label}
                className="rounded-2xl border border-[#DCE3ED] bg-white p-3.5 dark:border-[#233552] dark:bg-[#15233A]"
              >
                <div className="text-[11px] font-medium text-[#6C7D96] dark:text-[#AAB5C4]">
                  {m.label}
                </div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                  {m.value}
                  {m.unit && (
                    <span className="ml-1 text-xs font-normal text-[#6C7D96] dark:text-[#AAB5C4]">{m.unit}</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* 3D Molecular Viewport + Chemical Identifiers */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <Molecule3DViewport
                compoundName={active.compoundName}
                atoms={active.atoms}
                bonds={active.bonds}
                coordinateDimension={active.coordinateDimension}
                unavailableReason={active.unavailableReason}
                structureImageUrl={active.structureImageUrl}
                onSnapshotCaptured={onSnapshotCaptured}
              />
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-4 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      {active.compoundName}
                    </h3>
                    <div className="mt-0.5 font-mono text-xs tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                      {active.cid ? `PubChem CID ${active.cid}` : 'CID Unavailable'}
                    </div>
                  </div>
                  {safeExternalHref(active.pubchemUrl) && (
                    <a
                      href={safeExternalHref(active.pubchemUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                    >
                      <span>PubChem</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {safeImageSrc(active.structureImageUrl) && (
                  <div className="flex justify-center rounded-xl border border-[#DCE3ED] bg-white p-2 dark:border-[#233552]">
                    <img
                      src={safeImageSrc(active.structureImageUrl)}
                      alt={`${active.compoundName} 2D chemical structure`}
                      referrerPolicy="no-referrer"
                      className="h-36 w-full object-contain"
                    />
                  </div>
                )}

                <div className="space-y-2 border-t border-[#DCE3ED] pt-3 text-xs dark:border-[#233552]">
                  <div>
                    <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">IUPAC: </span>
                    <span className="break-all font-mono text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                      {active.iupacName || 'N/A'}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">SMILES: </span>
                    <span className="break-all font-mono text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                      {active.canonicalSmiles || 'N/A'}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">InChIKey: </span>
                    <span className="break-all font-mono text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                      {active.inChIKey || 'N/A'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 border-t border-[#DCE3ED] pt-3 text-xs text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]">
                {active.chemistryAnalysis.structureOverview}
              </div>
            </div>
          </div>

          {/* Functional Groups Breakdown */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
              Functional Groups & Pharmacophoric Significance
            </h3>
            {active.chemistryAnalysis.functionalGroups.length === 0 ? (
              <p className="mt-2 text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                No functional group breakdown extracted for this entry.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                      <th className="px-3 py-2.5">Functional Group</th>
                      <th className="px-3 py-2.5">Structural Moiety</th>
                      <th className="px-3 py-2.5">Pharmacological & Binding Role</th>
                      <th className="px-3 py-2.5">Evidence Basis</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                    {active.chemistryAnalysis.functionalGroups.map((fg, i) => (
                      <tr key={i} className="align-top">
                        <td className="px-3 py-2.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {fg.name}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#247BFA] dark:text-[#60A5FA]">
                          {fg.moiety}
                        </td>
                        <td className="px-3 py-2.5 leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                          {fg.pharmacologicalRole}
                        </td>
                        <td className="px-3 py-2.5 text-[#6C7D96] dark:text-[#AAB5C4]">
                          {fg.evidenceBasis}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 12-Point Pharmaceutical Chemistry Tabs */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
              {(
                [
                  ['sar', 'SAR & Activity'],
                  ['spr', 'SPR, Lipophilicity & Permeability'],
                  ['metabolism', 'Metabolism & Prodrugs'],
                  ['delivery', 'Delivery & Modifications'],
                  ['analogues', `Structural Analogues (${active.analogues.length})`],
                ] as Array<[ChemSectionTab, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setChemTab(id)}
                  className={`min-h-[36px] whitespace-nowrap rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    chemTab === id
                      ? 'bg-[#247BFA] text-white'
                      : 'text-[#4B5B73] hover:bg-[#EEF2F7] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:bg-[#1C2D4A] dark:hover:text-[#F5F7FA]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-4 space-y-4 text-sm leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
              {chemTab === 'sar' && (
                <>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Structure-Activity Relationship (SAR)
                    </h4>
                    <p className="mt-1.5">{active.chemistryAnalysis.structureActivityRelationship}</p>
                  </div>
                  <div className="border-t border-[#DCE3ED] pt-3 dark:border-[#233552]">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Supporting Scientific Evidence
                    </h4>
                    <ul className="mt-1.5 space-y-1 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                      {active.chemistryAnalysis.supportingEvidence.map((ev, i) => (
                        <li key={i}>• {ev}</li>
                      ))}
                    </ul>
                  </div>
                </>
              )}

              {chemTab === 'spr' && (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Structure-Property Relationship
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed">
                      {active.chemistryAnalysis.structurePropertyRelationship}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Lipophilicity & Hydrophilicity
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed">
                      {active.chemistryAnalysis.lipophilicityAndHydrophilicity}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Solubility & Permeability
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed">
                      {active.chemistryAnalysis.solubilityAndPermeability}
                    </p>
                  </div>
                </div>
              )}

              {chemTab === 'metabolism' && (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Drug Metabolism & Metabolic Transformations
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed">
                      {active.chemistryAnalysis.metabolismAndTransformations}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Prodrug Mechanisms & Activation
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed">
                      {active.chemistryAnalysis.prodrugMechanisms}
                    </p>
                  </div>
                </div>
              )}

              {chemTab === 'delivery' && (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Drug Delivery Systems & Formulation
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed">
                      {active.chemistryAnalysis.drugDeliverySystems}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
                      Chemical Modifications & Consequences
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed">
                      {active.chemistryAnalysis.chemicalModificationsAndConsequences}
                    </p>
                  </div>
                </div>
              )}

              {chemTab === 'analogues' && (
                <div className="space-y-4">
                  <p className="text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {active.chemistryAnalysis.analogueComparisonSummary}
                  </p>
                  {active.analogues.length > 0 ? (
                    <div className="overflow-x-auto rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                            <th className="px-3 py-2">Compound (PubChem CID)</th>
                            <th className="px-3 py-2">Formula</th>
                            <th className="px-3 py-2">MW (g/mol)</th>
                            <th className="px-3 py-2">XLogP</th>
                            <th className="px-3 py-2">TPSA (Å²)</th>
                            <th className="px-3 py-2">Pharmacological Comparison</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                          {active.analogues.map((an) => (
                            <tr key={an.cid} className="align-top">
                              <td className="px-3 py-2.5">
                                {safeExternalHref(an.pubchemUrl) ? (
                                  <a
                                    href={safeExternalHref(an.pubchemUrl)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-medium text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                                  >
                                    {an.name}
                                  </a>
                                ) : (
                                  <span className="font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                                    {an.name}
                                  </span>
                                )}
                                <div className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                                  CID {an.cid}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 font-mono text-[#4B5B73] dark:text-[#CBD5E1]">
                                {an.molecularFormula}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">
                                {an.molecularWeight != null ? an.molecularWeight.toFixed(2) : 'N/A'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">
                                {an.xLogP != null ? an.xLogP.toFixed(2) : 'N/A'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">
                                {an.tpsa != null ? an.tpsa.toFixed(1) : 'N/A'}
                              </td>
                              <td className="px-3 py-2.5 text-[#4B5B73] dark:text-[#AAB5C4]">
                                {an.pharmacologicalComparison || '2D PubChem structural analogue (>85% Tanimoto).'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                      No similar small-molecule analogues exceeded the 85% PubChem similarity threshold.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Scientific Mechanism Visuals Studio (1K/2K/4K Image & 16:9/9:16 Video) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* High-Resolution Image Generation */}
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Scientific Mechanism Illustration
                </h3>
                <span className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                  {generatedImg?.modelUsed ||
                    (imageSize === '1K' ? 'gemini-3.1-flash-lite-image' : 'gemini-nano-banana-2.1')}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Generate publication-grade receptor binding or drug delivery schematics at selectable resolution.
              </p>

              <div className="mt-3 space-y-3">
                <textarea
                  rows={2}
                  value={imgPrompt}
                  onChange={(e) => setImgPrompt(e.target.value)}
                  placeholder={`e.g. Schematic of ${active.compoundName} liposomal nanoparticle delivery across vascular endothelium`}
                  className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 rounded-xl bg-[#EEF2F7] p-0.5 dark:bg-[#0D1625]">
                      {(['1K', '2K', '4K'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setImageSize(sz)}
                          className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium ${
                            imageSize === sz
                              ? 'bg-white text-[#247BFA] shadow-xs dark:bg-[#15233A] dark:text-[#60A5FA]'
                              : 'text-[#4B5B73] dark:text-[#AAB5C4]'
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>

                    <select
                      value={imgAspect}
                      onChange={(e) => setImgAspect(e.target.value as '16:9' | '4:3' | '1:1')}
                      className="min-h-[34px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                    >
                      <option value="16:9">16:9</option>
                      <option value="4:3">4:3</option>
                      <option value="1:1">1:1</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateIllustration}
                    disabled={imgLoading}
                    className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>{imgLoading ? 'Generating...' : `Generate (${imageSize})`}</span>
                  </button>
                </div>

                {imgError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
                    {imgError}
                  </div>
                )}

                {generatedImg && safeImageSrc(generatedImg.url) && (
                  <div className="overflow-hidden rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
                    <img
                      src={safeImageSrc(generatedImg.url)}
                      alt="Generated scientific illustration"
                      className="w-full object-contain"
                    />
                    {generatedImg.caption && (
                      <p className="bg-[#F5F7FA] p-2.5 text-xs text-[#4B5B73] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                        {generatedImg.caption}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Mechanism Video Generation */}
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Pharmacological Mechanism Video
                </h3>
                <span className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                  gemini-omni-1.2-flash
                </span>
              </div>
              <p className="mt-1 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Synthesize a 6-second 16:9 or 9:16 cellular mechanism animation via the Interactions API.
              </p>

              <div className="mt-3 space-y-3">
                <textarea
                  rows={2}
                  value={vidPrompt}
                  onChange={(e) => setVidPrompt(e.target.value)}
                  placeholder={`e.g. ${active.compoundName} crossing cell membrane and engaging intracellular enzyme pocket`}
                  className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                />

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-xl bg-[#EEF2F7] p-0.5 dark:bg-[#0D1625]">
                    {(['16:9', '9:16'] as const).map((ar) => (
                      <button
                        key={ar}
                        type="button"
                        onClick={() => setVidAspect(ar)}
                        className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium ${
                          vidAspect === ar
                            ? 'bg-white text-[#247BFA] shadow-xs dark:bg-[#15233A] dark:text-[#60A5FA]'
                            : 'text-[#4B5B73] dark:text-[#AAB5C4]'
                        }`}
                      >
                        {ar}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateVideo}
                    disabled={vidLoading}
                    className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                  >
                    <Film className="h-3.5 w-3.5" />
                    <span>{vidLoading ? 'Rendering Video...' : 'Generate Video'}</span>
                  </button>
                </div>

                {vidError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
                    {vidError}
                  </div>
                )}

                {generatedVid && (
                  <video
                    src={generatedVid}
                    controls
                    className="w-full rounded-xl border border-[#DCE3ED] dark:border-[#233552]"
                  />
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
