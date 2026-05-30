require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), override: true });
const express = require('express');
const cors = require('cors');
const { paymentMiddleware, x402ResourceServer } = require('@x402/express');
const { bazaarResourceServerExtension } = require('@x402/extensions');
const { ExactEvmScheme } = require('@x402/evm/exact/server');
const { UptoEvmScheme } = require('@x402/evm/upto/server');
const { HTTPFacilitatorClient } = require('@x402/core/server');

const grantsRouter = require('./routes/grants');
const globalRouter = require('./routes/global');
const variantsRouter = require('./routes/variants');
const proteinRouter = require('./routes/protein');
const mcpRouter = require('./routes/mcp');

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3023;
const PAY_TO = process.env.PAY_TO_ADDRESS || '0x24FAcafEB49b4e3FACF0B3e69604A2F4640c9bf2';
const X402_NETWORK = process.env.X402_NETWORK || 'eip155:8453';
const FACILITATOR_URL = process.env.FACILITATOR_URL || 'https://x402.org/facilitator';

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'agenthealth', port: PORT }));
app.get('/.well-known/oauth-protected-resource', (req, res) => {
  res.json({ resource: 'https://health.memoryapi.org/mcp', authorization_servers: [], bearer_methods_supported: [], resource_documentation: 'https://memoryapi.org' });
});
app.get('/.well-known/oauth-authorization-server', (req, res) => {
  res.status(404).json({ error: 'No OAuth required.' });
});

app.get('/openapi.json', (req, res) => res.sendFile(require('path').join(__dirname, 'openapi.json')));

app.use('/mcp', mcpRouter);

try {
  const { createFacilitatorConfig } = require('@coinbase/x402');
  const rawConfig = createFacilitatorConfig(process.env.CDP_API_KEY_NAME, process.env.CDP_API_KEY_PRIVATE_KEY);
  const facilitatorClient = new HTTPFacilitatorClient({ url: rawConfig.url, createAuthHeaders: rawConfig.createAuthHeaders });
  const x402Server = new x402ResourceServer(facilitatorClient)
    .register(X402_NETWORK, new ExactEvmScheme())
    .register(X402_NETWORK, new UptoEvmScheme())
    .registerExtension(bazaarResourceServerExtension);

  app.use(paymentMiddleware(
    {
      'GET /x402/health/grants': {
        accepts: [{ scheme: 'exact', price: '$0.005', network: X402_NETWORK, payTo: PAY_TO }, { scheme: 'upto', price: '$0.005', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'NIH research grants — funded projects with award amounts, PIs, organizations, and abstracts. Filter by query, fiscal year, and institution.',
        extensions: { bazaar: { info: {
          description: 'NIH research grant data from RePORTER. Search active grants by topic, institution, or fiscal year. Returns award amounts and PI details.',
          input: { type: 'http', method: 'GET',
            queryParams: { q: 'cancer', year: '2025', institution: 'Harvard', limit: '10' },
            schema: { properties: {
              q: { type: 'string', description: 'Search query (default: cancer)' },
              year: { type: 'string', description: 'Fiscal year (default: current)' },
              institution: { type: 'string', description: 'Filter by organization name' },
              limit: { type: 'string', description: 'Results count (max 25)' }
            }, required: [] }
          },
          output: { example: { success: true, query: 'cancer', fiscal_year: 2025, total_grants: 5000, count: 10, grants: [{ project_id: '1R01CA123456-01', title: 'Cancer Research Study', award_amount: 500000, organization: 'Harvard University' }] } }
        }}}
      },

      'GET /x402/health/global': {
        accepts: [{ scheme: 'exact', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }, { scheme: 'upto', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'WHO Global Health Observatory — life expectancy, obesity, alcohol, air pollution by country.',
        extensions: { bazaar: { info: {
          description: 'WHO Global Health Observatory data. Get life expectancy, BMI/obesity, alcohol consumption, air pollution (PM2.5), and more by country and year.',
          input: { type: 'http', method: 'GET',
            queryParams: { indicator: 'WHOSIS_000001', country: 'USA', limit: '10' },
            schema: { properties: {
              indicator: { type: 'string', description: 'WHO indicator code or search term (e.g. WHOSIS_000001, life expectancy)' },
              country: { type: 'string', description: 'ISO3 country code (USA, CHN, GBR)' },
              limit: { type: 'string', description: 'Number of data points' }
            }, required: [] }
          },
          output: { example: { success: true, indicator: 'WHOSIS_000001', indicator_name: 'Life expectancy at birth (years)', country: 'USA', count: 10, data: [{ year: 2022, country: 'USA', value: 76.4, unit: 'years' }] } }
        }}}
      },

      'GET /x402/health/variants': {
        accepts: [{ scheme: 'exact', price: '$0.005', network: X402_NETWORK, payTo: PAY_TO }, { scheme: 'upto', price: '$0.005', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'ClinVar genetic variants — pathogenic/benign variants for any gene with clinical significance and conditions.',
        extensions: { bazaar: { info: {
          description: 'NCBI ClinVar genetic variant data. Search variants by gene symbol and clinical significance (pathogenic, benign, uncertain).',
          input: { type: 'http', method: 'GET',
            queryParams: { gene: 'BRCA1', significance: 'pathogenic', limit: '10' },
            schema: { properties: {
              gene: { type: 'string', description: 'Gene symbol (e.g. BRCA1, TP53, EGFR)' },
              significance: { type: 'string', description: 'pathogenic, benign, or uncertain' },
              limit: { type: 'string', description: 'Number of variants (max 25)' }
            }, required: [] }
          },
          output: { example: { success: true, gene: 'BRCA1', significance: 'pathogenic', count: 10, variants: [{ variation_id: '12345', title: 'NM_007294.4(BRCA1):c.68_69del (p.Glu23fs)', clinical_significance: 'Pathogenic', conditions: ['Hereditary breast ovarian cancer syndrome'] }] } }
        }}}
      },

      'GET /x402/health/protein': {
        accepts: [{ scheme: 'exact', price: '$0.005', network: X402_NETWORK, payTo: PAY_TO }, { scheme: 'upto', price: '$0.005', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'Human Protein Atlas — gene/protein expression by tissue and brain region.',
        extensions: { bazaar: { info: {
          description: 'Human Protein Atlas expression data. Get tissue-specific and brain-regional RNA expression levels for any gene.',
          input: { type: 'http', method: 'GET',
            queryParams: { gene: 'BRCA1', type: 'expression' },
            schema: { properties: {
              gene: { type: 'string', description: 'Gene symbol (e.g. BRCA1, TP53, APOE)' },
              type: { type: 'string', description: 'expression (normal tissues) or cancer (cancer RNA)' }
            }, required: [] }
          },
          output: { example: { success: true, gene: 'BRCA1', results_count: 1, proteins: [{ gene: 'BRCA1', ensembl: 'ENSG00000012048', uniprot: 'P38398', top_tissues: [{ tissue: 'breast', value: 12.4 }] }] } }
        }}}
      }
    },
    x402Server,
    { afterSettle: (req, res, next, s) => { const e = s?.extensionResponses; if (e) console.log('[CDP] EXTENSION-RESPONSES:', JSON.stringify(e)); next(); } },
    null, true
  ));

  console.log('✅ x402 payment middleware registered');
} catch (err) {
  console.warn('⚠️  x402 middleware skipped:', err.message);
}

app.use('/x402/health/grants', grantsRouter);
app.use('/x402/health/global', globalRouter);
app.use('/x402/health/variants', variantsRouter);
app.use('/x402/health/protein', proteinRouter);

app.listen(PORT, () => console.log(`AgentHealth running on port ${PORT}`));
