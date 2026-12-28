import fs from 'node:fs';

const OUT = process.env.REF_COVERAGE_OUT || '.tmp/reference-coverage';
const props = JSON.parse(fs.readFileSync(`${OUT}/props-audit.json`, 'utf8'));

const out = props.map(p => {
  const refVals = p.refValues.map(v => String(v.value ?? ''));
  const mineVals = p.mineValues.map(v => String(v.value ?? ''));
  return {
    type: p.type,
    name: p.name,
    refControl: p.refControl,
    refOptions: p.refValues,
    mineValues: mineVals,
    missing: refVals.filter(v => v !== '' && !mineVals.includes(v)),
  };
});
fs.writeFileSync(`${OUT}/values-audit.json`, JSON.stringify(out, null, 2));
console.log('values rows', out.length, 'with options', out.filter(x => x.refOptions.length).length);
