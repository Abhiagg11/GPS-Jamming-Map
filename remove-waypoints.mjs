import fs from 'node:fs';

const filePath = 'src/App.tsx';
const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);

const start = lines.findIndex((l) => l.includes('waypoints-section'));
const end = lines.findIndex(
  (l, i) => i > start && l.includes('routeAnalysis && stops.length >= 2')
);

if (start === -1 || end === -1 || start >= end) {
  console.error('Could not find waypoints boundaries:', { start, end });
  process.exit(1);
}

// Step back to include the preceding <div className="panel-divider" /> if right before waypoints
let cutStart = start;
if (start > 0 && lines[start - 1].includes('panel-divider')) {
  cutStart = start - 1;
}

const next = [...lines.slice(0, cutStart), ...lines.slice(end)].join('\n');
fs.writeFileSync(filePath, next, 'utf8');
console.log(`Removed lines ${cutStart + 1} to ${end} from ${filePath}`);
