/** Made-up garages for the UI demo (admin/02); real lists come from the API (admin/03). */
export interface DemoGarage {
  id: string;
  name: string;
  city: string;
  status: 'pending' | 'active' | 'suspended';
  jobs: number;
  trustScore: number;
}

const NAMES = [
  'Ali',
  'Bismillah',
  'Madina',
  'Al-Noor',
  'Khan',
  'Shah',
  'Pak',
  'Faisal',
  'City',
  'Star',
  'Royal',
  'Punjab',
  'Karachi',
  'Malik',
  'Friends',
  'Haji',
  'New',
  'Super',
  'Rehman',
  'Sadiq',
  'Awan',
  'Butt',
  'Prime',
  'Zam Zam',
  'Hassan',
];
const CITIES = ['Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan'];
const STATUSES: DemoGarage['status'][] = ['active', 'active', 'pending', 'active', 'suspended'];

export const DEMO_GARAGES: DemoGarage[] = NAMES.map((name, i) => ({
  id: `g${String(i + 1).padStart(2, '0')}`,
  name: `${name} Motors`,
  city: CITIES[i % CITIES.length]!,
  status: STATUSES[i % STATUSES.length]!,
  jobs: (i * 37) % 180,
  trustScore: 100 - ((i * 13) % 45),
}));
