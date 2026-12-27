import type { ParcelGeoJsonFeatureCollection } from '../types/parcel';

/**
 * Deneme amaçlı örnek TKGM GeoJSON parseli.
 * Bursa / Karacabey civarında ~110 m x 85 m ölçülerinde, yaklaşık 9.7 dönüm (9744 m²) tarla.
 * Koordinatlar GeoJSON standardına uygun olarak [boylam, enlem] sırasındadır.
 */
export const SAMPLE_PARCEL_GEOJSON: ParcelGeoJsonFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        il: 'Bursa',
        ilce: 'Karacabey',
        mahalle: 'Örnek Mahallesi',
        ada: '142',
        parsel: '8',
        alan: 9744,
        nitelik: 'Tarla',
        mevkii: 'Ova',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [28.360817, 40.214140],
            [28.362112, 40.214086],
            [28.362254, 40.214734],
            [28.361594, 40.214932],
            [28.360770, 40.214788],
            [28.360817, 40.214140],
          ],
        ],
      },
    },
  ],
};
