// Walks config.schema.json: fills defaults, clamps ranges, drops wrong types and
// unknown keys, and reports each fix as a warning so a typo never breaks the overlay.
const SCHEMA = require('../config.schema.json');

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function resolve(s) {
  if (s && s.$ref) {
    const target = s.$ref.replace('#/definitions/', '');
    return Object.assign({}, SCHEMA.definitions[target], s.default !== undefined ? { default: s.default } : {});
  }
  return s;
}

function normalize(value, schema = SCHEMA, path = '', warnings = []) {
  const s = resolve(schema);
  const fallback = () => clone(s.default);

  if (value === undefined) {
    const d = fallback();
    return d === undefined ? undefined : normalize(d, s, path, warnings);
  }

  switch (s.type) {
    case 'object': {
      if (!isObj(value)) {
        warnings.push(`${path || 'config'}: expected an object`);
        return s.default !== undefined ? normalize(fallback(), s, path, warnings) : undefined;
      }
      const out = {};
      const props = s.properties || {};
      for (const k of Object.keys(props)) {
        const v = normalize(value[k], props[k], path ? `${path}.${k}` : k, warnings);
        if (v !== undefined) out[k] = v;
      }
      for (const k of Object.keys(value)) {
        if (props[k]) continue;
        if (s.additionalProperties && s.additionalProperties !== true) {
          const v = normalize(value[k], s.additionalProperties, path ? `${path}.${k}` : k, warnings);
          if (v !== undefined) out[k] = v;
        } else if (s.additionalProperties !== true) {
          warnings.push(`${path ? path + '.' : ''}${k}: unknown setting, ignored`);
        }
      }
      for (const r of s.required || []) {
        if (out[r] === undefined) {
          warnings.push(`${path || 'config'}: missing "${r}"`);
          return undefined;
        }
      }
      return out;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        warnings.push(`${path}: expected a list`);
        return fallback();
      }
      const out = [];
      value.forEach((item, i) => {
        const v = normalize(item, s.items, `${path}[${i}]`, warnings);
        if (v !== undefined) out.push(v);
      });
      if (s.minItems && out.length < s.minItems) {
        warnings.push(`${path}: needs at least ${s.minItems} item(s)`);
        return undefined;
      }
      return out;
    }
    case 'number':
    case 'integer': {
      let n = typeof value === 'number' ? value : NaN;
      if (!Number.isFinite(n)) {
        warnings.push(`${path}: expected a number`);
        return fallback();
      }
      if (s.type === 'integer') n = Math.round(n);
      if (s.minimum !== undefined && n < s.minimum) {
        warnings.push(`${path}: ${n} is below ${s.minimum}, using ${s.minimum}`);
        n = s.minimum;
      }
      if (s.maximum !== undefined && n > s.maximum) {
        warnings.push(`${path}: ${n} is above ${s.maximum}, using ${s.maximum}`);
        n = s.maximum;
      }
      return n;
    }
    case 'boolean':
      if (typeof value !== 'boolean') {
        warnings.push(`${path}: expected true or false`);
        return fallback();
      }
      return value;
    case 'string':
      if (typeof value !== 'string') {
        warnings.push(`${path}: expected text`);
        return fallback();
      }
      if (s.enum && !s.enum.includes(value)) {
        warnings.push(`${path}: "${value}" is not one of ${s.enum.join(', ')}`);
        return fallback();
      }
      if (s.pattern && !new RegExp(s.pattern).test(value)) {
        warnings.push(`${path}: "${value}" is not valid`);
        return fallback();
      }
      return value;
    default:
      return clone(value);
  }
}

module.exports = { normalize, SCHEMA };
