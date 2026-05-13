import React, { useState, useEffect } from 'react';
import { Database, Filter, Layers, Plus, Trash2, Code, FileText, Activity, Clock, CheckCircle, AlertTriangle, GitMerge, Settings, Table, Save, Download } from 'lucide-react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { CDR_SCHEMA, IPDR_SCHEMA } from '../schemas';

const AGGREGATIONS = ['COUNT', 'SUM', 'AVG', 'MAX', 'MIN'];
const OPERATORS = ['=', '!=', '>', '<', '>=', '<=', 'IN', 'LIKE'];

export default function AnomalyRuleBuilder() {
  const [isSchemaMode, setIsSchemaMode] = useState(false);
  const [tableName, setTableName] = useState('target_ingestion.custom_records');
  const [schema, setSchema] = useState(CDR_SCHEMA);
  
  const [lookbackDays, setLookbackDays] = useState(7);
  
  const [selections, setSelections] = useState([
    { id: 1, type: 'raw', column: 'MOBILENUMBER', agg: '' },
    { id: 2, type: 'agg', column: 'DURATION', agg: 'SUM', alias: 'total_duration' }
  ]);
  
  const [filters, setFilters] = useState([
    { id: 1, column: 'PROTOCOL', operator: '=', value: 'MOC' }
  ]);
  
  const [groupBys, setGroupBys] = useState(['MOBILENUMBER']);
  
  const [cteLayers, setCteLayers] = useState([]);
  const [validationErrors, setValidationErrors] = useState([]);
  const [generatedSql, setGeneratedSql] = useState('');

  useEffect(() => {
    validateAndGenerateSQL();
  }, [schema, tableName, selections, filters, groupBys, lookbackDays, cteLayers]);

  const validateAndGenerateSQL = () => {
    // 1. Static Validation Logic
    const errors = [];
    const hasAggregations = selections.some(s => s.type === 'agg' && s.agg);
    
    if (hasAggregations) {
      const rawSelections = selections.filter(s => s.type === 'raw');
      rawSelections.forEach(sel => {
        if (!groupBys.includes(sel.column)) {
          errors.push(`Validation Error: Column '${sel.column}' is selected but not included in GROUP BY.`);
        }
      });
      
      const missingAliases = selections.filter(s => s.type === 'agg' && s.agg && (!s.alias || s.alias.trim() === ''));
      if (missingAliases.length > 0) {
        errors.push(`Validation Error: All aggregated selections require an Alias.`);
      }
    }

    setValidationErrors(errors);

    // 2. Generate Base SQL
    const table = tableName;
    
    // SELECT clause
    const selectStr = selections.map(sel => {
      if (sel.type === 'agg' && sel.agg) {
        return `  ${sel.agg}(\`${sel.column}\`) AS ${sel.alias || 'unnamed_agg'}`;
      }
      return `  \`${sel.column}\``;
    }).join(',\n');

    // WHERE clause (including partition date filter)
    const today = new Date('2026-05-12'); // Using today's context date
    const lookbackDate = new Date(today);
    lookbackDate.setDate(today.getDate() - lookbackDays);
    const lookbackDateStr = lookbackDate.toISOString().split('T')[0];

    let whereStr = `\`date\` >= '${lookbackDateStr}'`;
    
    if (filters.length > 0) {
      const filterConditions = filters.map(f => {
        const schemaCol = schema.find(c => c.name === f.column);
        const isNumeric = schemaCol?.type === 'numeric';
        
        let formattedValue = f.value;
        if (!isNumeric && f.operator !== 'IN') {
          formattedValue = `'${f.value}'`;
        } else if (f.operator === 'IN') {
           // Handle IN clause lists elegantly
           const listItems = f.value.split(',').map(v => isNumeric ? v.trim() : `'${v.trim()}'`);
           formattedValue = `(${listItems.join(', ')})`;
        }
        
        return `\`${f.column}\` ${f.operator} ${formattedValue}`;
      });
      whereStr += `\n  AND ` + filterConditions.join('\n  AND ');
    }

    // GROUP BY clause
    const groupByStr = groupBys.length > 0 ? `\nGROUP BY\n  ${groupBys.map(g => `\`${g}\``).join(', ')}` : '';

    const baseQuery = `SELECT\n${selectStr || '  *'}\nFROM\n  \`${table}\`\nWHERE\n  ${whereStr}${groupByStr}`;

    // 3. Handle CTE Chains
    if (cteLayers.length === 0) {
      setGeneratedSql(baseQuery);
    } else {
      let finalSql = `WITH base_data AS (\n${baseQuery.split('\n').map(line => `  ${line}`).join('\n')}\n)`;
      
      let previousLayerName = 'base_data';
      
      cteLayers.forEach((layer, index) => {
        const safeLayerName = (layer.name || `cte_layer_${index + 1}`).replace(/\s+/g, '_');
        
        let layerFilters = '';
        if (layer.filters && layer.filters.length > 0) {
           const conditions = layer.filters.map(f => {
              // Assume mostly numeric thresholds for post-agg CTEs for simplicity in this demo,
              // but standard typing could be applied here too based on base query aliases.
              const isString = f.operator === 'LIKE' || f.operator === 'IN' && isNaN(f.value.split(',')[0]);
              let val = f.value;
              if (isString && f.operator !== 'IN') val = `'${val}'`;
              return `\`${f.column}\` ${f.operator} ${val}`;
           }).join(' AND ');
           layerFilters = `\n  WHERE ${conditions}`;
        }
        
        finalSql += `,\n${safeLayerName} AS (\n  SELECT * FROM ${previousLayerName}${layerFilters}\n)`;
        previousLayerName = safeLayerName;
      });
      
      finalSql += `\n\nSELECT * FROM ${previousLayerName};`;
      setGeneratedSql(finalSql);
    }
  };

  // CTE Management
  const addCteLayer = () => {
    setCteLayers([...cteLayers, { 
      id: Date.now(), 
      name: `cte_layer_${cteLayers.length + 1}`,
      filters: [] 
    }]);
  };

  const removeCteLayer = (id) => {
    setCteLayers(cteLayers.filter(l => l.id !== id));
  };

  const updateCteLayerName = (id, name) => {
    setCteLayers(cteLayers.map(cte => cte.id === id ? { ...cte, name: name.replace(/\s+/g, '_') } : cte));
  };

  const addCteFilter = (layerId) => {
    // Get available columns (raw selections + aliases)
    const availableCols = selections.map(s => s.type === 'agg' ? s.alias : s.column).filter(Boolean);
    const firstCol = availableCols.length > 0 ? availableCols[0] : '';

    setCteLayers(cteLayers.map(cte => {
      if (cte.id === layerId) {
        return {
          ...cte,
          filters: [...(cte.filters || []), { id: Date.now(), column: firstCol, operator: '>', value: '' }]
        };
      }
      return cte;
    }));
  };

  const updateCteFilter = (layerId, filterId, field, value) => {
    setCteLayers(cteLayers.map(cte => {
      if (cte.id === layerId) {
        return {
          ...cte,
          filters: cte.filters.map(f => f.id === filterId ? { ...f, [field]: value } : f)
        };
      }
      return cte;
    }));
  };

  const removeCteFilter = (layerId, filterId) => {
    setCteLayers(cteLayers.map(cte => {
      if (cte.id === layerId) {
        return {
          ...cte,
          filters: cte.filters.filter(f => f.id !== filterId)
        };
      }
      return cte;
    }));
  };

  // Schema Helpers
  const addSchemaCol = () => {
    setSchema([...schema, { id: Date.now(), name: `new_col_${schema.length + 1}`, type: 'string', sampleValues: '' }]);
  };

  const updateSchemaCol = (id, field, value) => {
    setSchema(schema.map(col => col.id === id ? { ...col, [field]: value } : col));
  };

  const removeSchemaCol = (id) => {
    setSchema(schema.filter(col => col.id !== id));
  };

  const addSelection = () => {
    const firstCol = schema.length > 0 ? schema[0].name : '';
    setSelections([...selections, { id: Date.now(), type: 'raw', column: firstCol, agg: '' }]);
  };

  const updateSelection = (id, field, value) => {
    setSelections(selections.map(s => s.id === id ? { ...s, [field]: value } : s));
  };

  const removeSelection = (id) => {
    setSelections(selections.filter(s => s.id !== id));
  };

  const addFilter = () => {
    const firstCol = schema.length > 0 ? schema[0].name : '';
    setFilters([...filters, { id: Date.now(), column: firstCol, operator: '=', value: '' }]);
  };

  const updateFilter = (id, field, value) => {
    setFilters(filters.map(f => f.id === id ? { ...f, [field]: value } : f));
  };

  const removeFilter = (id) => {
    setFilters(filters.filter(f => f.id !== id));
  };

  return (
    <div className="min-h-screen bg-gray-900 text-gray-200 p-6 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-gray-700">
          <div className="flex items-center space-x-3">
            <Activity className="text-blue-400 w-8 h-8" />
            <h1 className="text-2xl font-semibold text-white">Target Anomaly Rule Builder</h1>
          </div>
          <div className="flex items-center space-x-4">
            {isSchemaMode ? (
              <button onClick={() => setIsSchemaMode(false)} className="flex items-center space-x-2 bg-green-600 hover:bg-green-500 px-4 py-2 rounded-lg transition-colors text-white font-medium shadow-lg shadow-green-900/20">
                <Save className="w-5 h-5" /> <span>Save Schema & Continue</span>
              </button>
            ) : (
              <button onClick={() => setIsSchemaMode(true)} className="flex items-center space-x-2 bg-gray-800 hover:bg-gray-700 border border-gray-600 px-4 py-2 rounded-lg transition-colors text-white font-medium shadow-lg shadow-gray-900/20">
                <Settings className="w-5 h-5 text-gray-400" /> <span>Edit Schema</span>
              </button>
            )}
          </div>
        </div>

        {/* Validation Banner */}
        {validationErrors.length > 0 && !isSchemaMode && (
          <div className="bg-red-900/40 border border-red-500 rounded-lg p-4 flex items-start space-x-3 text-red-200 animate-in fade-in">
            <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
            <ul className="list-disc list-inside space-y-1 text-sm">
              {validationErrors.map((err, i) => <li key={i}>{err}</li>)}
            </ul>
          </div>
        )}

        {isSchemaMode ? (
          <div className="bg-gray-800 border border-gray-700 rounded-lg p-6 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-4">
                <div className="flex items-center space-x-2">
                  <Table className="w-6 h-6 text-blue-400" />
                  <h2 className="text-xl font-medium text-white">Define Dataset Schema</h2>
                </div>
                <div className="flex items-center space-x-2 border-l border-gray-700 pl-4">
                  <Download className="w-4 h-4 text-gray-400" />
                  <select 
                    className="bg-gray-900 border border-gray-600 rounded px-2 py-1 text-sm text-gray-300 focus:border-blue-500 outline-none"
                    onChange={(e) => {
                      if (e.target.value === 'CDR') setSchema(CDR_SCHEMA);
                      if (e.target.value === 'IPDR') setSchema(IPDR_SCHEMA);
                    }}
                    defaultValue=""
                  >
                    <option value="" disabled>Load Preset...</option>
                    <option value="CDR">CDR Schema</option>
                    <option value="IPDR">IPDR Schema</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center space-x-3 bg-gray-900 px-3 py-1.5 rounded-md border border-gray-700 focus-within:border-blue-500 transition-colors">
                <Database className="w-4 h-4 text-gray-400" />
                <input 
                  type="text" 
                  className="bg-transparent border-none text-sm text-white focus:ring-0 outline-none w-64"
                  value={tableName}
                  onChange={(e) => setTableName(e.target.value)}
                  placeholder="Table Name (e.g. schema.table)"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-12 gap-4 px-2 text-xs font-semibold text-gray-400 uppercase tracking-wider">
                <div className="col-span-3">Column Name</div>
                <div className="col-span-2">Data Type</div>
                <div className="col-span-6">Sample Values (Comma separated)</div>
                <div className="col-span-1 text-right">Actions</div>
              </div>
              
              {schema.map((col) => (
                <div key={col.id} className="grid grid-cols-12 gap-4 items-center bg-gray-900/50 p-2 rounded border border-gray-700 hover:border-gray-600 transition-colors">
                  <div className="col-span-3">
                    <input 
                      type="text" 
                      className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-1.5 text-sm text-white focus:border-blue-500 outline-none"
                      value={col.name}
                      onChange={(e) => updateSchemaCol(col.id, 'name', e.target.value.replace(/\s+/g, '_'))}
                      placeholder="column_name"
                    />
                  </div>
                  <div className="col-span-2">
                    <select 
                      className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-1.5 text-sm text-white focus:border-blue-500 outline-none"
                      value={col.type}
                      onChange={(e) => updateSchemaCol(col.id, 'type', e.target.value)}
                    >
                      <option value="string">String</option>
                      <option value="numeric">Numeric</option>
                      <option value="date">Date / Timestamp</option>
                    </select>
                  </div>
                  <div className="col-span-6">
                    <input 
                      type="text" 
                      className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-1.5 text-sm text-white focus:border-blue-500 outline-none"
                      value={col.sampleValues}
                      onChange={(e) => updateSchemaCol(col.id, 'sampleValues', e.target.value)}
                      placeholder="e.g. val1, val2, val3..."
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button onClick={() => removeSchemaCol(col.id)} className="p-1.5 text-gray-400 hover:text-red-400 hover:bg-red-400/10 rounded transition-colors">
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              ))}
              
              <button onClick={addSchemaCol} className="flex items-center space-x-2 text-sm bg-gray-800 hover:bg-gray-700 border border-gray-600 px-4 py-2 rounded transition-colors text-gray-200 mt-4">
                <Plus className="w-4 h-4 text-blue-400" /> <span>Add Column</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
            
            {/* Builder Area */}
            <div className="lg:col-span-2 space-y-4">
              
              {/* Time Filter Rule */}
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-4 flex items-center justify-between">
                 <div className="flex items-center space-x-3">
                   <Clock className="w-5 h-5 text-blue-400" />
                   <div>
                     <h3 className="font-medium text-white text-sm">Data Processing Window</h3>
                     <p className="text-xs text-gray-400">Controls the `DATE` partition scan.</p>
                   </div>
                 </div>
                 <div className="flex items-center space-x-2">
                    <span className="text-sm text-gray-400">Last</span>
                    <input 
                      type="number" 
                      min="1"
                      className="bg-gray-900 border border-gray-600 rounded w-16 px-2 py-1 text-sm text-white focus:border-blue-500 outline-none"
                      value={lookbackDays}
                      onChange={(e) => setLookbackDays(parseInt(e.target.value) || 1)}
                    />
                    <span className="text-sm text-gray-400">days</span>
                 </div>
              </div>

              {/* Selections / Metrics */}
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center space-x-2">
                    <Code className="w-5 h-5 text-purple-400" />
                    <h2 className="text-lg font-medium text-white">Metrics & Selections</h2>
                  </div>
                  <button onClick={addSelection} className="flex items-center space-x-1 text-sm text-purple-400 hover:text-purple-300 transition-colors">
                    <Plus className="w-4 h-4" /> <span>Add Selection</span>
                  </button>
                </div>
                
                <div className="space-y-3">
                  {selections.map((sel) => (
                    <div key={sel.id} className="flex items-center space-x-3 bg-gray-900 p-2 rounded border border-gray-700">
                      <select 
                        className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-white focus:border-blue-500 outline-none"
                        value={sel.type}
                        onChange={(e) => updateSelection(sel.id, 'type', e.target.value)}
                      >
                        <option value="raw">Raw Column</option>
                        <option value="agg">Aggregation</option>
                      </select>

                      {sel.type === 'agg' && (
                        <select 
                          className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-blue-300 focus:border-blue-500 outline-none"
                          value={sel.agg}
                          onChange={(e) => updateSelection(sel.id, 'agg', e.target.value)}
                        >
                          <option value="">Select Agg...</option>
                          {AGGREGATIONS.map(a => <option key={a} value={a}>{a}</option>)}
                        </select>
                      )}

                      <select 
                        className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-white focus:border-blue-500 outline-none flex-1"
                        value={sel.column}
                        onChange={(e) => updateSelection(sel.id, 'column', e.target.value)}
                      >
                        {schema.map(c => <option key={c.name} value={c.name}>{c.name} ({c.type})</option>)}
                      </select>

                      {sel.type === 'agg' && (
                        <input 
                          type="text" 
                          placeholder="Alias (e.g. total_calls)" 
                          className="w-1/3 bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-white focus:border-blue-500 outline-none"
                          value={sel.alias || ''}
                          onChange={(e) => updateSelection(sel.id, 'alias', e.target.value.replace(/\s+/g, '_'))}
                        />
                      )}

                      <button onClick={() => removeSelection(sel.id)} className="p-1.5 text-gray-400 hover:text-red-400 transition-colors">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Filters / Conditions */}
              {}
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center space-x-2">
                    <Filter className="w-5 h-5 text-green-400" />
                    <h2 className="text-lg font-medium text-white">Rule Conditions</h2>
                  </div>
                  <button onClick={addFilter} className="flex items-center space-x-1 text-sm text-green-400 hover:text-green-300 transition-colors">
                    <Plus className="w-4 h-4" /> <span>Add Condition</span>
                  </button>
                </div>
                
                <div className="space-y-3">
                  {filters.map((filter) => {
                    const schemaCol = schema.find(c => c.name === filter.column);
                    const samples = schemaCol?.sampleValues 
                      ? schemaCol.sampleValues.split(',').map(s => s.trim()).filter(s => s) 
                      : [];

                    return (
                      <div key={filter.id} className="flex items-center space-x-3 bg-gray-900 p-2 rounded border border-gray-700">
                        <select 
                          className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-white focus:border-blue-500 outline-none flex-1"
                          value={filter.column}
                          onChange={(e) => updateFilter(filter.id, 'column', e.target.value)}
                        >
                          {schema.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
                        </select>

                        <select 
                          className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-green-300 focus:border-blue-500 outline-none"
                          value={filter.operator}
                          onChange={(e) => updateFilter(filter.id, 'operator', e.target.value)}
                        >
                          {OPERATORS.map(o => <option key={o} value={o}>{o}</option>)}
                        </select>

                        <div className="flex-1 relative">
                          <input 
                            type="text" 
                            list={`samples-${filter.id}`}
                            placeholder="Value" 
                            className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-white focus:border-blue-500 outline-none"
                            value={filter.value}
                            onChange={(e) => updateFilter(filter.id, 'value', e.target.value)}
                          />
                          {samples.length > 0 && (
                            <datalist id={`samples-${filter.id}`}>
                              {samples.map(val => <option key={val} value={val} />)}
                            </datalist>
                          )}
                        </div>

                        <button onClick={() => removeFilter(filter.id)} className="p-1.5 text-gray-400 hover:text-red-400 transition-colors">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                  {filters.length === 0 && <p className="text-sm text-gray-500 italic">No conditions added. Query will run against all target data.</p>}
                </div>
              </div>

              {/* Group By */}
              {}
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                <div className="flex items-center space-x-2 mb-4">
                  <Layers className="w-5 h-5 text-orange-400" />
                  <h2 className="text-lg font-medium text-white">Grouping (GROUP BY)</h2>
                </div>
                <div className="flex flex-wrap gap-2">
                  {schema.map(c => (
                    <button
                      key={c.name}
                      onClick={() => {
                        if (groupBys.includes(c.name)) {
                          setGroupBys(groupBys.filter(g => g !== c.name));
                        } else {
                          setGroupBys([...groupBys, c.name]);
                        }
                      }}
                      className={`px-3 py-1.5 text-sm rounded border transition-colors ${
                        groupBys.includes(c.name) 
                          ? 'bg-orange-500/20 border-orange-500 text-orange-300' 
                          : 'bg-gray-900 border-gray-700 text-gray-400 hover:border-gray-500'
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* CTE Section */}
              {}
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-4 border-l-4 border-l-blue-500">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center space-x-2">
                    <GitMerge className="w-5 h-5 text-blue-400" />
                    <div>
                      <h2 className="text-lg font-medium text-white">Data Pipeline (CTEs)</h2>
                      <p className="text-xs text-gray-400">Chain multiple CTEs to filter on aggregated aliases.</p>
                    </div>
                  </div>
                  <button onClick={addCteLayer} className="flex items-center space-x-1 text-sm bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 px-3 py-1.5 rounded transition-colors">
                    <Plus className="w-4 h-4" /> <span>Add CTE Layer</span>
                  </button>
                </div>

                {cteLayers.length === 0 ? (
                   <p className="text-sm text-gray-500 italic py-2">No CTEs added. Outputting standard query.</p>
                ) : (
                  <div className="space-y-4">
                    {cteLayers.map((layer, index) => {
                       const previousLayerName = index === 0 ? 'base_data' : cteLayers[index - 1].name;
                       const availableCols = selections.map(s => s.type === 'agg' ? s.alias : s.column).filter(Boolean);

                       return (
                        <div key={layer.id} className="bg-gray-900 border border-gray-700 rounded p-4 relative">
                          <button onClick={() => removeCteLayer(layer.id)} className="absolute top-3 right-3 text-gray-500 hover:text-red-400 transition-colors">
                             <Trash2 className="w-4 h-4" />
                          </button>
                          
                          <div className="flex items-center space-x-3 mb-4 pr-8">
                             <span className="text-xs font-bold text-gray-500 uppercase tracking-wide w-12">CTE {index + 1}</span>
                             <input 
                               type="text" 
                               className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-blue-300 focus:border-blue-500 outline-none flex-1 font-mono"
                               value={layer.name}
                               onChange={(e) => updateCteLayerName(layer.id, e.target.value)}
                               placeholder="layer_name"
                             />
                             <div className="text-xs text-gray-400 flex items-center bg-gray-800 px-2 py-1 rounded">
                               Reads from: <span className="text-blue-200 ml-1 font-mono">{previousLayerName}</span>
                             </div>
                          </div>

                          <div className="space-y-2 pl-15">
                            <div className="flex items-center justify-between mb-2">
                               <span className="text-sm font-medium text-gray-300">Layer Filters</span>
                               <button onClick={() => addCteFilter(layer.id)} className="text-xs text-blue-400 hover:text-blue-300 flex items-center">
                                 <Plus className="w-3 h-3 mr-1" /> Add Filter
                               </button>
                            </div>
                            
                            {(!layer.filters || layer.filters.length === 0) && (
                               <p className="text-xs text-gray-600 italic">Pass-through layer (no filters applied).</p>
                            )}
                            
                            {layer.filters && layer.filters.map(filter => (
                              <div key={filter.id} className="flex items-center space-x-2 bg-gray-800 p-1.5 rounded border border-gray-700">
                                <select 
                                  className="bg-gray-900 border border-gray-600 rounded px-2 py-1 text-xs text-white focus:border-blue-500 outline-none flex-1"
                                  value={filter.column}
                                  onChange={(e) => updateCteFilter(layer.id, filter.id, 'column', e.target.value)}
                                >
                                  {availableCols.map(c => <option key={c} value={c}>{c}</option>)}
                                </select>
                                <select 
                                  className="bg-gray-900 border border-gray-600 rounded px-2 py-1 text-xs text-blue-300 focus:border-blue-500 outline-none w-20"
                                  value={filter.operator}
                                  onChange={(e) => updateCteFilter(layer.id, filter.id, 'operator', e.target.value)}
                                >
                                  {OPERATORS.map(o => <option key={o} value={o}>{o}</option>)}
                                </select>
                                <input 
                                  type="text" 
                                  placeholder="Threshold" 
                                  className="w-1/3 bg-gray-900 border border-gray-600 rounded px-2 py-1 text-xs text-white focus:border-blue-500 outline-none"
                                  value={filter.value}
                                  onChange={(e) => updateCteFilter(layer.id, filter.id, 'value', e.target.value)}
                                />
                                <button onClick={() => removeCteFilter(layer.id, filter.id)} className="p-1 text-gray-500 hover:text-red-400">
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                       );
                    })}
                  </div>
                )}
              </div>

            </div>

            {/* Output Area */}
            {}
            <div className="lg:col-span-1">
              <div className="bg-gray-800 border border-gray-700 rounded-lg overflow-hidden flex flex-col h-full sticky top-6">
                <div className="bg-gray-900 px-4 py-3 border-b border-gray-700 flex items-center space-x-2">
                  <FileText className="w-5 h-5 text-gray-400" />
                  <h2 className="font-medium text-white">Generated Spark SQL</h2>
                </div>
                
                <div className="p-4 flex-1 bg-[#1e1e1e] relative">
                  {validationErrors.length === 0 && (
                    <div className="absolute top-2 right-2 text-xs flex items-center space-x-1 text-green-400 bg-green-400/10 px-2 py-1 rounded">
                      <CheckCircle className="w-3 h-3" /> <span>Valid Syntax</span>
                    </div>
                  )}
                  <div className="mt-4 text-sm font-mono text-left">
                    <SyntaxHighlighter 
                      language="sql" 
                      style={vscDarkPlus}
                      customStyle={{ margin: 0, background: 'transparent', padding: 0 }}
                      wrapLongLines={true}
                    >
                      {generatedSql}
                    </SyntaxHighlighter>
                  </div>
                </div>

                <div className="p-4 bg-gray-900 border-t border-gray-700">
                  <button 
                    className={`w-full font-medium py-2 px-4 rounded transition-colors shadow-lg ${
                      validationErrors.length > 0 
                        ? 'bg-gray-700 text-gray-400 cursor-not-allowed' 
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-500/20'
                    }`}
                    disabled={validationErrors.length > 0}
                    onClick={() => {
                       console.log("Saving Rule Payload:", { tableName, schema, selections, filters, groupBys, cteLayers, sql: generatedSql });
                    }}
                  >
                    Save Target Anomaly Rule
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
