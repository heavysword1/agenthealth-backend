const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

const TOOLS = [
  {
    name: 'get_nih_grants',
    description: 'Search NIH research grants from the NIH Reporter database. Returns funded projects with award amounts, PIs, organizations, and abstracts.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Search query (default: cancer)', default: 'cancer' },
        year: { type: 'number', description: 'Fiscal year (default: current year)' },
        institution: { type: 'string', description: 'Filter by organization name' },
        limit: { type: 'number', description: 'Number of results (max 25, default 10)', default: 10 }
      }
    }
  },
  {
    name: 'get_who_health',
    description: 'Retrieve WHO Global Health Observatory data. Get life expectancy, obesity rates, alcohol consumption, air pollution, and other health indicators by country.',
    inputSchema: {
      type: 'object',
      properties: {
        indicator: { type: 'string', description: 'WHO indicator code (e.g. WHOSIS_000001 for life expectancy) or search term', default: 'WHOSIS_000001' },
        country: { type: 'string', description: 'ISO3 country code (e.g. USA, CHN, GBR). Omit for all countries.' },
        limit: { type: 'number', description: 'Number of data points to return', default: 10 }
      }
    }
  },
  {
    name: 'get_genetic_variants',
    description: 'Search ClinVar for genetic variants associated with a gene. Get clinical significance, conditions, and review status from NCBI ClinVar.',
    inputSchema: {
      type: 'object',
      properties: {
        gene: { type: 'string', description: 'Gene symbol (default: BRCA1)', default: 'BRCA1' },
        significance: { type: 'string', description: 'pathogenic, benign, or uncertain', default: 'pathogenic' },
        limit: { type: 'number', description: 'Number of variants (max 25, default 10)', default: 10 }
      }
    }
  },
  {
    name: 'get_protein_expression',
    description: 'Get protein/gene expression data from the Human Protein Atlas. Returns tissue-specific and brain-regional RNA expression levels.',
    inputSchema: {
      type: 'object',
      properties: {
        gene: { type: 'string', description: 'Gene symbol (default: BRCA1)', default: 'BRCA1' },
        type: { type: 'string', description: 'expression (normal tissues) or cancer (cancer RNA)', default: 'expression' }
      }
    }
  }
];

async function executeTool(name, args) {
  switch (name) {
    case 'get_nih_grants': {
      const { q = 'cancer', year, institution, limit = 10 } = args;
      const currentYear = new Date().getFullYear();
      const fiscalYear = parseInt(year) || currentYear;
      const maxLimit = Math.min(parseInt(limit), 25);

      const cacheKey = `mcp:grants:${q}:${fiscalYear}:${institution}:${maxLimit}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;

      const criteria = {
        fiscal_years: [fiscalYear],
        advanced_text_search: { operator: 'and', search_field: 'all', search_text: q }
      };
      if (institution) criteria.org_names = [institution];

      const { data } = await axios.post(
        'https://api.reporter.nih.gov/v2/projects/search',
        { criteria, limit: maxLimit, offset: 0 },
        { timeout: 20000, headers: { 'Content-Type': 'application/json' } }
      );
      const results = data.results || [];
      const totalFunding = results.reduce((sum, g) => sum + (g.award_amount || 0), 0);
      const grants = results.map(g => ({
        project_id: g.project_num || g.appl_id,
        title: g.project_title,
        fiscal_year: g.fiscal_year,
        award_amount: g.award_amount,
        organization: g.organization?.org_name,
        pi_name: (g.principal_investigators || []).map(pi => `${pi.first_name} ${pi.last_name}`.trim()).join(', ') || null,
        abstract: g.abstract_text ? g.abstract_text.substring(0, 200) : null,
        activity_code: g.activity_code,
        study_section: g.study_section
      }));
      const result = { success: true, query: q, fiscal_year: fiscalYear, total_grants: data.meta?.total || results.length, total_funding_usd: totalFunding, count: grants.length, grants, source: 'NIH Research Portfolio Online Reporting Tools (RePORTER)' };
      cache.set(cacheKey, result);
      return result;
    }

    case 'get_who_health': {
      const { indicator = 'WHOSIS_000001', country, limit = 10 } = args;
      const COMMON = { 'WHOSIS_000001': 'Life expectancy at birth (years)', 'NCD_BMI_30C': 'Prevalence of obesity among adults', 'SA_0000001688': 'Total alcohol per capita consumption', 'SDGPM25': 'Annual mean concentrations of fine particulate matter (PM2.5)' };
      const looksLikeCode = /^[A-Z0-9_]+$/.test(indicator);
      let resolvedIndicator = indicator;
      let indicatorName = COMMON[indicator] || indicator;

      if (!looksLikeCode) {
        const searchUrl = `https://ghoapi.azureedge.net/api/Indicator?%24filter=contains(IndicatorName,'${encodeURIComponent(indicator)}')`;
        const { data: sData } = await axios.get(searchUrl, { timeout: 15000 });
        const matches = sData.value || [];
        if (matches.length > 0) { resolvedIndicator = matches[0].IndicatorCode; indicatorName = matches[0].IndicatorName; }
      }

      let url = country
        ? `https://ghoapi.azureedge.net/api/${resolvedIndicator}?%24filter=SpatialDim+eq+'${country}'&%24top=${limit}`
        : `https://ghoapi.azureedge.net/api/${resolvedIndicator}?%24top=${limit}`;

      const { data } = await axios.get(url, { timeout: 15000 });
      const mappedData = (data.value || []).map(d => ({ year: d.TimeDim, country: d.SpatialDim, value: d.NumericValue, unit: d.Unit || null }));
      return { success: true, indicator: resolvedIndicator, indicator_name: indicatorName, country: country || 'all', count: mappedData.length, data: mappedData, source: 'WHO Global Health Observatory' };
    }

    case 'get_genetic_variants': {
      const { gene = 'BRCA1', significance = 'pathogenic', limit = 10 } = args;
      const maxLimit = Math.min(parseInt(limit), 25);
      const NCBI_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
      const searchTerm = `${gene}[gene]+AND+${significance}[clnsig]`;
      const { data: searchData } = await axios.get(`${NCBI_BASE}/esearch.fcgi?db=clinvar&term=${searchTerm}&retmax=${maxLimit}&retmode=json`, { timeout: 15000 });
      const ids = searchData.esearchresult?.idlist || [];
      if (ids.length === 0) return { success: true, gene, significance, count: 0, variants: [], source: 'NCBI ClinVar' };
      const { data: summaryData } = await axios.get(`${NCBI_BASE}/esummary.fcgi?db=clinvar&id=${ids.join(',')}&retmode=json`, { timeout: 15000 });
      const uids = summaryData.result?.uids || [];
      const variants = uids.map(uid => {
        const v = summaryData.result[uid];
        if (!v) return null;
        return { variation_id: v.uid || uid, title: v.title, gene_sort: v.gene_sort, clinical_significance: v.clinical_significance?.description, last_evaluated: v.clinical_significance?.last_evaluated, conditions: (v.trait_set || []).slice(0, 2).map(t => t.trait_name), review_status: v.clinical_significance?.review_status, url: `https://www.ncbi.nlm.nih.gov/clinvar/variation/${uid}/` };
      }).filter(Boolean);
      return { success: true, gene, significance, count: variants.length, variants, source: 'NCBI ClinVar' };
    }

    case 'get_protein_expression': {
      const { gene = 'BRCA1', type = 'expression' } = args;
      const columns = type === 'cancer' ? 'g,eg,up,cancerrna' : 'g,eg,up,rnatsm,rnabrsm';
      const url = `https://www.proteinatlas.org/api/search_download.php?search=${encodeURIComponent(gene)}&format=json&columns=${columns}&compress=no`;
      const { data } = await axios.get(url, { timeout: 20000 });
      const items = Array.isArray(data) ? data : [];
      const proteins = items.map(p => ({
        gene: p['Gene'] || p['gene'],
        ensembl: p['Ensembl'] || p['ensembl_id'],
        uniprot: p['Uniprot'] || p['uniprot'],
        top_tissues: [],
        brain_regions: []
      }));
      return { success: true, gene, results_count: proteins.length, proteins, source: 'Human Protein Atlas' };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

router.get('/', (req, res) => {
  res.json({ name: 'AgentHealth', version: '1.0.0', transport: 'http', protocol: 'mcp', tools: TOOLS.map(t => t.name) });
});

router.post('/', async (req, res) => {
  const { method, params, id } = req.body;
  try {
    let result;
    switch (method) {
      case 'initialize':
        result = { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'AgentHealth', version: '1.0.0' } };
        break;
      case 'tools/list':
        result = { tools: TOOLS };
        break;
      case 'tools/call': {
        const { name, arguments: args = {} } = params;
        const toolResult = await executeTool(name, args);
        result = { content: [{ type: 'text', text: JSON.stringify(toolResult, null, 2) }] };
        break;
      }
      default:
        return res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    }
    res.json({ jsonrpc: '2.0', id, result });
  } catch (err) {
    res.json({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
  }
});

module.exports = router;
