import { mountTour } from './viewer.js';

const tour = await (await fetch('tour.json')).json();
document.title = tour.title || document.title;
mountTour(document.getElementById('tour'), tour, (key) => 'fotos/' + key + '.jpg');
