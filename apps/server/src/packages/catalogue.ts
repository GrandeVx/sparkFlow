import type { LtxModels, PackageView } from '@spark-flow/core';

// The ComfyUI / Tela model folder a file goes in, and the loader input that takes it.
export type ModelKind = 'diffusion_models' | 'text_encoders' | 'vae';
export type PackageFile = {
  role: keyof LtxModels | 'checkpoint';
  kind: ModelKind;
  // Where it is on Hugging Face: `revision` is a commit, so the content cannot change under us.
  repo: string;
  revision: string;
  path: string;
  size: number;
  sha256: string;
};

export type ModelPackage = Pick<PackageView, 'id' | 'label' | 'family' | 'variant' | 'needsToken' | 'licence' | 'repo'> & {
  files: readonly PackageFile[];
  // A package installed by hand outside our data folder (root-owned, read-only to us): its files are at
  // `<installedAt>/<kind>/<file name>` and ComfyUI's own extra_model_paths.yaml names them without a folder. We neither
  // install nor delete it.
  installedAt?: string;
};

const licence = 'LTX-2.x Community License Agreement';
const official = { repo: 'Lightricks/LTX-2.5', revision: '49b093a39c19169a8a81721dcc541e07e945232f' };
const gguf = { repo: 'unsloth/LTX-2.5-GGUF', revision: 'ac3c540c6025903784336e99b2dc179385c4c3b7' };
// An ungated mirror of the official repo with the same layout and VAEs; its text encoder differs from the official one.
const mirror = { repo: 'comfyicu/LTX-2.5', revision: '1026e00f808dbd9601911479b22d65b760737dc8' };
const uncensored = { repo: 'ChrisColeTech/LTX-2.5-uncensored-v1.1-FP8', revision: '592aaa11f13a7e480169455aa885f58c42d89766' };
const telaRepo = { repo: 'sfumato-ai/MiniMax-H3-INT4', revision: '7b3aca37f1a8447cf60e64108a0e6ae12a5cec2b' };
const h3OfficialRepo = { repo: 'Comfy-Org/MiniMax-H3', revision: '4b53a35191437de05370da548e59aeabe2a5a09a' };
const telaLicence = 'MiniMax-H3 Model License';
const vaes = (from: { repo: string; revision: string }, prefix = 'vae/'): PackageFile[] => [
  { ...from, role: 'video_vae_name', kind: 'vae', path: `${prefix}ltx-2.5-video-vae-bf16.safetensors`, size: 1_472_223_346, sha256: '847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3' },
  { ...from, role: 'audio_vae_name', kind: 'vae', path: `${prefix}ltx-2.5-audio-vae-bf16.safetensors`, size: 364_866_540, sha256: 'c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5' },
];

// Sizes and sha256 as Hugging Face listed them on 2026-11-12 (`/api/models/<repo>/revision/<revision>?blobs=true`).
export const modelPackages: readonly ModelPackage[] = [
  {
    id: 'ltx25-official',
    label: 'LTX-2.5 official (int8)',
    family: 'ltx25',
    variant: 'official',
    needsToken: true,
    licence,
    repo: official.repo,
    files: [
      { ...official, role: 'unet_name', kind: 'diffusion_models', path: 'diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors', size: 21_504_034_224, sha256: 'c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334' },
      { ...official, role: 'clip_name', kind: 'text_encoders', path: 'text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors', size: 15_372_969_374, sha256: '6ce688a0aa98a5fa36a9f1e6c3f42152a498cc2b53ee8c15674c64244f91487f' },
      ...vaes(official),
    ],
  },
  {
    id: 'ltx25-community',
    label: 'LTX-2.5 community (GGUF Q8)',
    family: 'ltx25',
    variant: 'community',
    needsToken: false,
    licence,
    repo: gguf.repo,
    files: [
      { ...gguf, role: 'unet_name', kind: 'diffusion_models', path: 'distilled/ltx-2.5-22b-distilled-Q8_0.gguf', size: 22_779_666_816, sha256: '110f262ab19e1580613fd6d0cc9a58b91ddfd79b5dc603d137f4ba3b62a874ba' },
      { ...mirror, role: 'clip_name', kind: 'text_encoders', path: 'text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors', size: 15_372_971_786, sha256: '09a89e084de1a149c3de60cfe9dfd3e5161967eb09eea39e806fcdeffdd568de' },
      ...vaes(mirror),
    ],
  },
  {
    id: 'ltx25-uncensored',
    label: 'LTX-2.5 uncensored v1.1 (FP8)',
    family: 'ltx25',
    variant: 'uncensored',
    needsToken: false,
    // The repo states none ("unknown"); it is a fine-tune of LTX-2.5.
    licence: `Not stated (a fine-tune of LTX-2.5: ${licence})`,
    repo: uncensored.repo,
    installedAt: '/opt/ai/ltx25-lab/community/split',
    files: [
      { ...uncensored, role: 'unet_name', kind: 'diffusion_models', path: 'split/diffusion_models/ltx25_uncensored_v1.1-fp8_scaled.safetensors', size: 21_473_651_432, sha256: '25a62cfdbcf7337c5c610447ce446330d21ccde44c8d31a4ae725bab0a9e9de9' },
      { ...uncensored, role: 'clip_name', kind: 'text_encoders', path: 'split/text_encoders/gemma4_12b_ltx25_uncensored-int8.safetensors', size: 13_157_517_698, sha256: '61e0ada28e8e016e5c5bbd7a830b0c4ed4a574a203e0d7d347db6474b77d00c9' },
      { ...uncensored, role: 'video_vae_name', kind: 'vae', path: 'split/vae/ltx25_uncensored_video_vae.safetensors', size: 1_472_223_346, sha256: '847e14ca7f3355debca0cea4eaa24ac0fbcdf0061da054ac89ca638a869ddba3' },
      { ...uncensored, role: 'audio_vae_name', kind: 'vae', path: 'split/vae/ltx25_uncensored_audio_vae.safetensors', size: 364_866_540, sha256: 'c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5' },
    ],
  },
  {
    id: 'tela-h3-codecs',
    label: 'MiniMax-H3 Shared Codecs (Text + Video/Audio VAE)',
    family: 'tela-h3',
    variant: 'codecs',
    needsToken: false,
    licence: telaLicence,
    repo: h3OfficialRepo.repo,
    files: [
      {
        ...h3OfficialRepo,
        role: 'clip_name',
        kind: 'text_encoders',
        path: 'text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors',
        size: 27_141_342_152,
        sha256: 'bc2ced0fbea64757fa9acddccfc0b3f4819d1dcf1da6c124d690d368be283923',
      },
      {
        ...h3OfficialRepo,
        role: 'video_vae_name',
        kind: 'vae',
        path: 'vae/minimax_h3_video_vae_int8_convrot.safetensors',
        size: 2_811_065_184,
        sha256: '52a2c8c73583c86e4f41cdcce3a6ad0ea562987bc0bf3d60a0cef5f5c8e60c0e',
      },
      {
        ...h3OfficialRepo,
        role: 'audio_vae_name',
        kind: 'vae',
        path: 'vae/minimax_h3_audio_vae_fp32.safetensors',
        size: 605_254_808,
        sha256: '8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48',
      },
    ],
  },
  {
    id: 'tela-h3-fl2va-int4',
    label: 'MiniMax-H3 FL2VA (INT4 W4A8)',
    family: 'tela-h3',
    variant: 'fl2va-int4',
    needsToken: false,
    licence: telaLicence,
    repo: telaRepo.repo,
    files: [
      {
        ...telaRepo,
        role: 'checkpoint',
        kind: 'diffusion_models',
        path: 'dit/minimax-h3-fl2va-int4.safetensors',
        size: 11_776_375_210,
        sha256: '2ac9f51e2aa70aa4e2808fd0c8d3f8d45965a5b5bf2e2242728fb0bccee47153',
      },
    ],
  },
  {
    id: 'tela-h3-fl2va-int8',
    label: 'MiniMax-H3 FL2VA (INT8 ConvRot)',
    family: 'tela-h3',
    variant: 'fl2va-int8',
    needsToken: false,
    licence: telaLicence,
    repo: h3OfficialRepo.repo,
    files: [
      {
        ...h3OfficialRepo,
        role: 'checkpoint',
        kind: 'diffusion_models',
        path: 'diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors',
        size: 20_970_379_616,
        sha256: 'e889202c41dafb67b10d67b97f0d8541508036a6090af23425a5c2615d03c47a',
      },
    ],
  },
  {
    id: 'tela-h3-fl2va-bf16',
    label: 'MiniMax-H3 FL2VA (BF16 Reference)',
    family: 'tela-h3',
    variant: 'fl2va-bf16',
    needsToken: false,
    licence: telaLicence,
    repo: h3OfficialRepo.repo,
    files: [
      {
        ...h3OfficialRepo,
        role: 'checkpoint',
        kind: 'diffusion_models',
        path: 'diffusion_models/minimax_h3_fl2va_pruned_bf16.safetensors',
        size: 40_225_724_176,
        sha256: 'a32572fb90b5508b201ec7c2eddcc184b13ddfd3c6f6d2cf06a0b46535d541b4',
      },
    ],
  },
  {
    id: 'tela-h3-ref2va-int4',
    label: 'MiniMax-H3 Ref2VA (INT4 W4A8)',
    family: 'tela-h3',
    variant: 'ref2va-int4',
    needsToken: false,
    licence: telaLicence,
    repo: telaRepo.repo,
    files: [
      {
        ...telaRepo,
        role: 'checkpoint',
        kind: 'diffusion_models',
        path: 'dit/minimax-h3-ref2va-int4.safetensors',
        size: 11_773_628_456,
        sha256: '158ea7d687b3d91a71a99eb6ebbac342b11a651d8c34481331be88ecac69d7ea',
      },
    ],
  },
  {
    id: 'tela-h3-image-int4',
    label: 'MiniMax-H3 Image (INT4 W4A8)',
    family: 'tela-h3',
    variant: 'image-int4',
    needsToken: false,
    licence: telaLicence,
    repo: telaRepo.repo,
    files: [
      {
        ...telaRepo,
        role: 'checkpoint',
        kind: 'diffusion_models',
        path: 'dit/minimax-h3-image-int4.safetensors',
        size: 11_785_306_586,
        sha256: '4dadf4aaef6200671e774066249eaa2faf06aa3184bef11f913f4230930ffa05',
      },
    ],
  },
];

// The variant each family runs on until one is activated: the one installed before packages existed.
export const defaultActive: Readonly<Record<ModelPackage['family'], string>> = {
  ltx25: 'ltx25-uncensored',
  'tela-h3': 'tela-h3-fl2va-int4',
};

export const fileName = (file: PackageFile) => file.path.split('/').at(-1) ?? file.path;
