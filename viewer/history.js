"use strict";

const district = "https://bengaluruurban.nic.in/en/";
const cubbon = district + "tourist-place/cubbon-park/";
const lalbagh = "https://lalbaghbotanicalgarden.com/lalbagh-glass-house/";
const curzon = "Curzon Collection, British Library";
const commons = "https://commons.wikimedia.org/wiki/File:";
const photos = {
  fort: [2012, "Inside Bengaluru Fort", "Aravind V", "Bangalore_Fort_Inside_Panorama.jpg", "by-sa/3.0"],
  museum: [1890, "Government Museum", curzon, "Government_Museum,_Bangalore_(1890)_from_the_Curzon_Collection's_'Souvenir_of_Mysore_Album'.jpg"],
  cubbon: [1890, "Cubbon Park", curzon, "Cubbon_Park,_Bangalore_(1890)._Curzon_Collection's_'Souvenir_of_Mysore_Album'.jpg"],
  palace: [1890, "Bangalore Palace", curzon, "Palace,_Bangalore_(1890)._Curzon_Collection's_'Souvenir_of_Mysore_Album'.jpg"],
  lalbagh: [2010, "Flower show inside the Glass House", "Rameshng", "Lalbagh_glass_house_during_flower_show_2010.jpg", "by/3.0"],
  soudha: [2019, "Vidhana Soudha", "IM3847", "Panorama_of_Vidhana_Soudha,_Bengaluru_(January_2019).jpg", "by-sa/4.0"],
  campus: [2011, "Infosys campus, Bengaluru", "Uditsaikia", "InfosysBangloreCampus.jpg", "by-sa/3.0"],
  domlur: [2016, "Domlur 2nd Stage", "Subhashish Panigrahi", "360°_panoramic_view_of_Domlur_2nd_Stage,_Bengaluru,_Karnataka,_India.JPG", "by-sa/4.0"],
};

// Pins locate the subject, not necessarily the photographer. The Domlur pin uses camera GPS.
const historyStops = [
  {
    year: 1537, place: "Bengaluru Fort", lat: 12.9629, lon: 77.5755, photo: "fort",
    title: "A mud fort marks the beginning",
    story: "Kempe Gowda built a mud fort under the Vijayanagara Empire. The old market town grew around it. The surviving stone walls in the photograph belong to a later fort.",
    source: district + "history/",
  },
  {
    year: 1760, place: "Lalbagh", lat: 12.9507, lon: 77.5848, photo: "lalbagh",
    title: "A royal garden takes root",
    story: "Hyder Ali began a garden south of the old town. More than a century would pass before the iron and glass pavilion in the photograph appeared among the trees.",
    source: lalbagh,
  },
  {
    year: 1791, place: "Tipu Sultan’s Summer Palace", lat: 12.9593, lon: 77.5736,
    title: "A palace inside the fort",
    story: "Tipu Sultan completed the summer residence begun by Hyder Ali. The palace stood inside the walls of the old fort, a short walk from today’s market.",
    source: district + "tourist-place/tipu-sultans-summer-palace/",
  },
  {
    year: 1809, place: "Cantonment", lat: 12.9934, lon: 77.598,
    title: "A second town emerges",
    story: "The British moved their cantonment to Bangalore, outside the old town. The two settlements grew under different administrations until they merged in 1949.",
    source: district + "history/",
  },
  {
    year: 1865, place: "Government Museum", lat: 12.9749, lon: 77.5965, photo: "museum",
    title: "A museum starts with public donations",
    story: "The museum first displayed donated specimens in a rented building. Its later home, shown in this photograph, stands on the edge of Cubbon Park.",
    source: "https://archaeology.karnataka.gov.in/69/the-government-museum-bangalore/en",
  },
  {
    year: 1870, place: "Cubbon Park", lat: 12.97425, lon: 77.59219, photo: "cubbon",
    title: "A park between two towns",
    story: "John Meade established the park, with the landscape planned by Richard Sankey. First known as Meade’s Park, it later took the name that still appears on the metro station.",
    source: cubbon,
  },
  {
    year: 1873, place: "Bangalore Palace", lat: 12.9987, lon: 77.592, photo: "palace",
    title: "A royal residence north of town",
    story: "A palace was commissioned for Chamarajendra Wadiyar X of Mysore. In the 1890 photograph, horse-drawn carriages wait below the turreted entrance.",
    source: "https://en.wikipedia.org/wiki/Bengaluru_Palace",
  },
  {
    year: 1882, place: "Sankey Tank", lat: 13.0101, lon: 77.5741,
    title: "A reservoir for a thirsty city",
    story: "Following the famine of the 1870s, Richard Sankey built a reservoir to help protect the city against water shortages. Its banks now sit between Malleswaram and Sadashivanagar.",
    source: "https://en.wikipedia.org/wiki/Sankey_Tank",
  },
  {
    year: 1890, place: "Cubbon Park", lat: 12.97425, lon: 77.59219, photo: "cubbon",
    title: "A carriage under the trees",
    story: "Look down the road past the tree on the left. A horse-drawn carriage crosses the park in this photograph from the Souvenir of Mysore album, twenty years after the park was established.",
    source: commons + photos.cubbon[3],
  },
  {
    year: 1890, place: "Lalbagh Glass House", lat: 12.9507, lon: 77.5848, photo: "lalbagh",
    title: "A glass roof for exotic plants",
    story: "Built in 1889–90, the Albert Victor Conservatory was modelled on England’s Crystal Palace. Its iron arches now frame Lalbagh’s flower shows.",
    source: lalbagh,
  },
  {
    year: 1898, place: "Basavanagudi", lat: 12.941, lon: 77.5746,
    title: "The plague reshapes housing",
    story: "The plague outbreak brought fresh urgency to relieving congestion. New layouts in Basavanagudi and Malleswaram gave residents an alternative to the crowded old town.",
    source: "https://www.hindustantimes.com/cities/bengaluru-news/100-years-apart-a-tale-of-bengaluru-s-two-pandemics-101615173182005.html",
  },
  {
    year: 1905, place: "KR Market", lat: 12.9656, lon: 77.5766,
    title: "The streetlights come on",
    story: "On 5 August, electric lamps lit Siddakatte, today’s KR Market. The power travelled from the hydroelectric works at Shivanasamudra on the Cauvery.",
    source: "https://www.deccanherald.com/india/karnataka/bengaluru/when-a-bengaluru-street-lit-up-first-time-4018431",
  },
  {
    year: 1909, place: "Indian Institute of Science", lat: 13.0219, lon: 77.5671,
    title: "A home for research",
    story: "The Indian Institute of Science was established on 27 May. Mysore provided land and funding for Jamsetji Tata’s project. The first 24 students joined in 1911.",
    source: "https://iisc.ac.in/history/",
  },
  {
    year: 1927, place: "Cubbon Park", lat: 12.97425, lon: 77.59219, photo: "cubbon",
    title: "A new name for Cubbon Park",
    story: "The park was officially renamed Sri Chamarajendra Park for the silver jubilee of Krishnaraja Wadiyar IV’s reign. The older name stayed in everyday use.",
    source: cubbon,
  },
  {
    year: 1941, place: "HAL Airport", lat: 12.95, lon: 77.6682,
    title: "Aircraft production takes off",
    story: "The airfield opened alongside Hindustan Aircraft’s factory. During the Second World War the site became a repair base for Allied aircraft, before later handling commercial flights.",
    source: "https://en.wikipedia.org/wiki/HAL_Airport",
  },
  {
    year: 1948, place: "Jayanagar", lat: 12.9299, lon: 77.582,
    title: "A planned neighbourhood in the south",
    story: "On 20 August, Governor-General C. Rajagopalachari inaugurated Jayanagar. Its numbered blocks became a familiar way to navigate south Bengaluru.",
    source: "https://www.deccanherald.com/india/karnataka/bengaluru/sprightly-jayanagar-now-in-its-75th-year-2657079",
  },
  {
    year: 1956, place: "Vidhana Soudha", lat: 12.9797, lon: 77.5907, photo: "soudha",
    title: "A legislature in local granite",
    story: "Four years of construction ended here in 1956. Workers used granite quarried around Mallasandra and Hessaraghatta, with contrasting stones from elsewhere in the region.",
    source: "https://kla.kar.nic.in/council/vds.htm",
  },
  {
    year: 1978, place: "Electronic City", lat: 12.8492, lon: 77.6631, photo: "campus",
    title: "An electronics township",
    story: "KEONICS established Electronic City on land in Konappana Agrahara and Doddathogur. The photograph shows the later Infosys campus, not the original site in 1978.",
    source: "https://en.wikipedia.org/wiki/Electronic_City",
  },
  {
    year: 1994, place: "Whitefield · ITPL", lat: 12.9866, lon: 77.7377,
    title: "A technology park in the east",
    story: "An India–Singapore joint venture started the International Tech Park project in Whitefield. Its first phase took shape over the next several years.",
    source: "https://en.wikipedia.org/wiki/International_Tech_Park,_Bengaluru",
  },
  {
    year: 2003, place: "Hebbal Flyover", lat: 13.0428, lon: 77.5899,
    title: "Roads cross above Hebbal",
    story: "The flyover opened in December at the junction of the Outer Ring Road and the road north towards Bellary, beside Hebbal Lake.",
    source: "https://timesofindia.indiatimes.com/city/bengaluru/Indias-longest-flyover-opens/articleshow/394292.cms",
  },
  {
    year: 2009, place: "Kaikondrahalli Lake", lat: 12.9126, lon: 77.6749,
    title: "A neighbourhood restores its lake",
    story: "Residents and the city worked on two phases of restoration from 2009 to 2011. Residents helped redraw the plan to keep more of the lake open water rather than plant over it.",
    source: "https://data-opencity.sgp1.cdn.digitaloceanspaces.com/Documents/Recent/Kaikondrahalli-lake-case-study-June-2016.pdf",
  },
  {
    year: 2010, place: "Lalbagh Glass House", lat: 12.9507, lon: 77.5848, photo: "lalbagh",
    title: "The August flower show",
    story: "A photographer captured the exhibition beneath the Glass House roof. Pan from end to end to follow the lines of the ironwork and the visitors gathered around the displays.",
    source: commons + photos.lalbagh[3],
  },
  {
    year: 2011, place: "MG Road", lat: 12.9756, lon: 77.6069,
    title: "The first Namma Metro ride",
    story: "On 20 October the first section opened between MG Road and Baiyappanahalli. The elevated tracks stretched 6.7 km east from the centre.",
    source: "https://www.alstom.com/press-releases-news/2011/10/inauguration_of_bangalore_metro",
  },
  {
    year: 2016, place: "Domlur 2nd Stage", lat: 12.965461, lon: 77.637844, photo: "domlur",
    title: "A street corner, all the way around",
    story: "On 18 February, Subhashish Panigrahi made a full photo sphere here. Turn from the corrugated fence towards the houses, then look up into the branches above the street.",
    source: commons + photos.domlur[3],
  },
  {
    year: 2017, place: "Bellandur Lake", lat: 12.9361, lon: 77.6666,
    title: "A lake catches fire",
    story: "A February fire at Bellandur Lake drew the National Green Tribunal’s attention. In April the tribunal ordered action against industrial pollution and waste dumping.",
    source: "https://www.hindustantimes.com/india-news/bengaluru-s-burning-lake-ngt-orders-industries-to-be-shut-imposes-rs-5-lakh-fine/story-0qFwjaSwrATIGxQQTQQLWM.html",
  },
  {
    year: 2023, place: "Whitefield Metro", lat: 12.9961, lon: 77.7577,
    title: "Trains reach Whitefield",
    story: "Passenger services began on 26 March on the 13.7 km stretch from Krishnarajapura to Whitefield. This was the eastern section, not yet a through ride to the centre.",
    source: "https://www.railwaygazette.com/metros/bengaluru-metro-purple-line-extension-opens/63877.article",
  },
  {
    year: 2025, place: "Bommasandra", lat: 12.8219, lon: 77.6824,
    title: "The Yellow Line opens",
    story: "The new metro line was inaugurated on 10 August. Its 16 stations connect the RV Road end of the route with Bommasandra along the southern technology corridor.",
    source: "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=2154848",
  },
];
