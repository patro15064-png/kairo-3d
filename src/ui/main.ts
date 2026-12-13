import { extractArchitectureWithByok, isCustomTrainedEndpoint } from '../engine/byokRouter';
import {
  handleExportFormat,
  parseUploadedKairoFile,
  restoreFromLocationHash,
  shareGraphViaUrlHash,
} from '../engine/exportShare';
import { parseInputOffline } from '../engine/localCodeParser';
import { fetchPublicSourceDigest } from '../engine/publicSources';
import { WorkspaceController } from './workspaceController';

const controller = new WorkspaceController();

controller.setActionHandlers({
  onOfflineParse: async (tab, codeText, githubUrl) => {
    try {
      if (tab === 'github') {
        controller.setLoading(true, 'Fetching public GitHub repository digest...');
        const digest = await fetchPublicSourceDigest(githubUrl);
        const graph = parseInputOffline(digest);
        controller.closeModal('modal-input');
        controller.applyExtractedGraph(graph);
        controller.showToast(
          `Parsed ${graph.nodes.length} Kairo logo cubes from repository`,
          'success'
        );
        return;
      }

      if (tab === 'upload') {
        const fileInput = document.getElementById('input-file-upload') as HTMLInputElement | null;
        const file = fileInput?.files?.[0];
        if (!file) {
          controller.showToast('Please select a .kairo.json file first', 'error');
          return;
        }
        const graph = await parseUploadedKairoFile(file);
        controller.closeModal('modal-input');
        controller.applyExtractedGraph(graph);
        controller.showToast(`Loaded ${graph.nodes.length} services from ${file.name}`, 'success');
        return;
      }

      const graph = parseInputOffline(codeText);
      controller.closeModal('modal-input');
      controller.applyExtractedGraph(graph);
      controller.showToast(`Parsed ${graph.nodes.length} Kairo logo cubes offline`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse input.';
      controller.showToast(msg, 'error');
    } finally {
      controller.setLoading(false);
    }
  },

  onAiExtract: async (tab, codeText, githubUrl, provider, apiKey) => {
    if (tab === 'upload') {
      const fileInput = document.getElementById('input-file-upload') as HTMLInputElement | null;
      const file = fileInput?.files?.[0];
      if (!file) {
        controller.showToast('Please select a .kairo.json file first', 'error');
        return;
      }
      try {
        const graph = await parseUploadedKairoFile(file);
        controller.closeModal('modal-input');
        controller.applyExtractedGraph(graph);
        controller.showToast(`Loaded ${graph.nodes.length} services from ${file.name}`, 'success');
      } catch (err) {
        controller.showToast(err instanceof Error ? err.message : 'Invalid file.', 'error');
      }
      return;
    }

    const requiresKey =
      provider !== 'Local Ollama' &&
      provider !== 'Kairo Cloud' &&
      !(provider === 'Hugging Face' && isCustomTrainedEndpoint());
    if (requiresKey && !apiKey.trim()) {
      controller.showToast(
        'Enter your BYOK API key first, or close this dialog and click Offline Fast Parse.',
        'error'
      );
      document.getElementById('btn-open-byok')?.click();
      (document.getElementById('byok-key') as HTMLInputElement | null)?.focus();
      return;
    }

    controller.closeModal('modal-input');
    controller.setLoading(true, `Extracting architecture via ${provider}...`);

    try {
      const result = await extractArchitectureWithByok({
        tab,
        codeText,
        githubUrl,
        provider,
        apiKey,
        onStatus: (msg) => controller.setLoading(true, msg),
      });
      controller.applyExtractedGraph(result.graph);
      controller.showToast(
        result.notice,
        result.usedFallback || result.degraded ? '' : 'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI extraction failed.';
      controller.showToast(msg, 'error');
    } finally {
      controller.setLoading(false);
    }
  },

  onFileUpload: async (file) => {
    try {
      const graph = await parseUploadedKairoFile(file);
      controller.closeModal('modal-input');
      controller.applyExtractedGraph(graph);
      controller.showToast(`Loaded ${graph.nodes.length} services from ${file.name}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid .kairo.json file.';
      controller.showToast(msg, 'error');
    }
  },

  onShare: async (graph, rps) => {
    await shareGraphViaUrlHash(graph, rps);
    controller.showToast('Compressed shareable URL hash (#g=...) copied to clipboard', 'success');
  },

  onExport: (format, graph, getSnapshotDataUrl) => {
    handleExportFormat(format, graph, getSnapshotDataUrl);
    controller.showToast(`Exported as ${format.toUpperCase()}`, 'success');
  },
});

controller.init();

const restored = restoreFromLocationHash();
if (restored?.kind === 'graph') {
  controller.applyExtractedGraph(restored.graph, restored.rps);
  controller.showToast('Restored shared architecture from URL hash', 'success');
} else if (restored?.kind === 'preset') {
  controller.loadPreset(restored.presetKey);
} else {
  controller.loadPreset('upi');
}
