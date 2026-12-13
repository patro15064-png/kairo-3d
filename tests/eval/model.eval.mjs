import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from '../harness.mjs';
import { EVAL_CASES, scoreGraph, summarize, formatReport } from '../fixtures.mjs';

// Measures the trained Kairo model against the deterministic offline parser on the same
// held-out inputs. Skips cleanly without a key, so `npm test` stays offline and hermetic.
//
//   KAIRO_EVAL_KEY=hf_...            required to run
//   KAIRO_EVAL_PROVIDER              default "Hugging Face"
//   KAIRO_EVAL_MIN_PASS              default 0.6, the absolute bar the model must clear
//   KAIRO_EXPECT_TRAINED=1           fail if the trained model was not the one that answered
//   KAIRO_EVAL_ENDPOINT              score a self-hosted endpoint (e.g. llama-server) instead
//   KAIRO_EVAL_MODEL                 model id to request from that endpoint

const API_KEY = (process.env.KAIRO_EVAL_KEY ?? '').trim();
const PROVIDER = process.env.KAIRO_EVAL_PROVIDER ?? 'Hugging Face';
const MIN_PASS = Number(process.env.KAIRO_EVAL_MIN_PASS ?? '0.6');
const EXPECT_TRAINED = process.env.KAIRO_EXPECT_TRAINED === '1';
const ENDPOINT = (process.env.KAIRO_EVAL_ENDPOINT ?? '').trim();
const MODEL_ID = (process.env.KAIRO_EVAL_MODEL ?? '').trim();

const modules = API_KEY
  ? await loadModules(['/src/engine/byokRouter.ts', '/src/engine/localCodeParser.ts'])
  : null;

after(closeHarness);

test('trained Kairo model is not worse than the offline parser', async (t) => {
  if (!API_KEY) {
    t.skip('set KAIRO_EVAL_KEY to score a live provider');
    return;
  }

  const router = modules['/src/engine/byokRouter.ts'];
  const parser = modules['/src/engine/localCodeParser.ts'];

  // Without this the eval could only ever score the HF router, which cannot serve a fine-tune,
  // so a self-hosted llama-server / vLLM endpoint could never be measured.
  if (ENDPOINT || MODEL_ID) {
    router.configureTrainedModel({ endpointUrl: ENDPOINT, modelId: MODEL_ID });
  }

  const baseline = [];
  const model = [];
  const fallbacks = [];

  for (const testCase of EVAL_CASES) {
    baseline.push({ id: testCase.id, ...scoreGraph(parser.parseInputOffline(testCase.input), testCase) });

    const result = await router.extractArchitectureWithByok({
      tab: 'paste',
      codeText: testCase.input,
      githubUrl: '',
      provider: PROVIDER,
      apiKey: API_KEY,
    });

    // extractArchitectureWithByok swallows provider errors and silently re-runs the offline
    // parser, so a fallback result must never be counted as a model pass.
    if (result.usedFallback) {
      fallbacks.push(`${testCase.id}: ${result.notice}`);
      model.push({ id: testCase.id, score: 0, misses: ['provider-fallback'] });
      continue;
    }

    model.push({ id: testCase.id, ...scoreGraph(result.graph, testCase) });
  }

  const baselineMean = summarize(baseline);
  const modelMean = summarize(model);
  const delta = modelMean - baselineMean;

  console.log(formatReport('OFFLINE PARSER BASELINE', baseline));
  console.log(formatReport(`${PROVIDER} MODEL`, model));
  console.log(
    `\n  delta ${delta >= 0 ? '+' : ''}${(delta * 100).toFixed(1)} pts ` +
      `(model ${(modelMean * 100).toFixed(1)}% vs parser ${(baselineMean * 100).toFixed(1)}%)`
  );
  if (fallbacks.length > 0) {
    console.log(`\n  ${fallbacks.length}/${EVAL_CASES.length} cases fell back to the offline parser:`);
    for (const line of fallbacks) console.log(`    - ${line}`);
  }

  assert.ok(
    fallbacks.length < EVAL_CASES.length,
    `every case fell back to the offline parser, so nothing was measured:\n${fallbacks.join('\n')}`
  );

  if (EXPECT_TRAINED) {
    assert.equal(
      fallbacks.length,
      0,
      `KAIRO_EXPECT_TRAINED=1 but ${fallbacks.length} case(s) did not use the trained model:\n${fallbacks.join('\n')}`
    );
  }

  assert.ok(
    modelMean >= MIN_PASS,
    `model scored ${(modelMean * 100).toFixed(1)}%, below the ${(MIN_PASS * 100).toFixed(0)}% bar (KAIRO_EVAL_MIN_PASS)`
  );
  assert.ok(
    delta >= 0,
    `model scored ${(modelMean * 100).toFixed(1)}%, which is ${(-delta * 100).toFixed(1)} pts worse than the offline parser at ${(baselineMean * 100).toFixed(1)}% — the training run did not help on these inputs`
  );
});
