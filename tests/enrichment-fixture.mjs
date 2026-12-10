import { runDiscovery } from '../js/discovery/engine.js';

export const enrichmentDataset = {
  pathogens: [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Test Pathogen' },
  ],
  effectors: [
    { entity_id: 'PM-EFF-0001', effector_id: 1, effector_name: 'Test Effector', pathogen_id: 1 },
  ],
  // Overlapping pathway membership is designed so the Focus pathway is significant.
  host_proteins: [
    { entity_id: 'H1', protein_name: 'Protein <A>', uniprot_id: 'P1', pathways: ['Focus', 'Broad', 'Other'] },
    { entity_id: 'H2', protein_name: 'Protein B', uniprot_id: 'P2', pathways: ['Focus', 'Broad'] },
    { entity_id: 'H3', protein_name: 'Protein C', uniprot_id: 'P3', pathways: ['Focus', 'Other'] },
    { entity_id: 'H4', protein_name: 'Protein D', uniprot_id: 'P4', pathways: ['Broad', 'Other'] },
    { entity_id: 'H5', protein_name: 'Protein E', uniprot_id: 'P5', pathways: ['Broad'] },
    { entity_id: 'H6', protein_name: 'Protein F', uniprot_id: 'P6', pathways: ['Broad'] },
    { entity_id: 'H7', protein_name: 'Protein G', uniprot_id: 'P7', pathways: ['Broad'] },
    { entity_id: 'H8', protein_name: 'Protein H', uniprot_id: 'P8', pathways: ['Broad'] },
    { entity_id: 'H9', protein_name: 'Protein I', uniprot_id: 'P9', pathways: ['Broad', 'Rare'] },
    { entity_id: 'H10', protein_name: 'Protein J', uniprot_id: 'P10', pathways: ['Other', 'Rare'] },
  ],
  interactions: ['H1', 'H2', 'H3'].map((host_protein_id) => ({
    host_protein_id,
    effector_id: 'PM-EFF-0001',
    interaction_id: `PM-INT-000${host_protein_id}`,
  })),
};

export function enrichmentResult() {
  return runDiscovery(enrichmentDataset).modules.find((module) => module.id === 'functional-enrichment');
}
