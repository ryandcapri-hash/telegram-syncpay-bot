export const ADMIN_PROFILES = [
  {
    id: 'ryan-azevedo',
    name: 'Ryan Azevedo',
    location: 'Jardim Mitsutani, São Paulo · Brasil',
    weatherQuery: 'Jardim Mitsutani, São Paulo, Brazil',
    timezone: 'America/Sao_Paulo',
    locale: 'pt-BR',
  },
  {
    id: 'ryan-dcapri',
    name: 'Ryan dCapri',
    location: 'Fermentelos, Aveiro · Portugal',
    weatherQuery: 'Fermentelos, Aveiro, Portugal',
    timezone: 'Europe/Lisbon',
    locale: 'pt-PT',
  },
  {
    id: 'caio',
    name: 'Caio',
    location: 'São Gonçalo do Sapucaí, Minas Gerais · Brasil',
    weatherQuery: 'São Gonçalo do Sapucaí, Minas Gerais, Brazil',
    timezone: 'America/Sao_Paulo',
    locale: 'pt-BR',
  },
];

export function publicAdminProfiles() {
  return ADMIN_PROFILES.map(({ id, name, location, timezone, locale }) => ({ id, name, location, timezone, locale }));
}
