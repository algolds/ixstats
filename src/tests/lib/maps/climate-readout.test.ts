import { rainSentence, temperatureSentence, type ClimateReading } from "~/lib/maps/climate-readout";

const reading = (part: Partial<ClimateReading>): ClimateReading => ({
  temps: [8, 9, 11, 14, 17, 21, 25, 24, 21, 17, 13, 10],
  rains: [80, 70, 60, 50, 40, 20, 10, 20, 40, 60, 80, 90],
  meanTemperature: 16,
  annualRain: 620,
  ...part,
});

describe("temperatureSentence", () => {
  it("names the coldest and the warmest month", () => {
    expect(temperatureSentence(reading({}))).toBe(
      "about 16 °C, from 8 °C in January to 25 °C in July"
    );
  });

  it("says all year under 3 °C between months", () => {
    const temps = [25, 26, 27, 27, 26, 26, 25, 25, 26, 26, 26, 25];
    expect(temperatureSentence(reading({ temps, meanTemperature: 26 }))).toBe(
      "about 26 °C all year"
    );
  });
});

describe("rainSentence", () => {
  it("names the wettest month", () => {
    expect(rainSentence(reading({}))).toBe("about 620 mm a year, wettest in December");
  });

  it("says spread evenly when the wettest and driest are within 10 mm", () => {
    const rains = [70, 80, 70, 80, 70, 80, 70, 80, 70, 80, 70, 80];
    expect(rainSentence(reading({ rains, annualRain: 900 }))).toBe(
      "about 900 mm a year, spread evenly"
    );
  });

  it("names no season under 120 mm a year", () => {
    const rains = [10, 10, 10, 0, 0, 10, 10, 10, 10, 0, 0, 0];
    expect(rainSentence(reading({ rains, annualRain: 70 }))).toBe("about 70 mm a year");
    const peaked = [0, 0, 0, 0, 0, 20, 40, 40, 10, 0, 0, 0];
    expect(rainSentence(reading({ rains: peaked, annualRain: 110 }))).toBe("about 110 mm a year");
    expect(rainSentence(reading({ rains: peaked, annualRain: 120 }))).toBe(
      "about 120 mm a year, wettest in July"
    );
  });

  it("says under 10 mm for a desert", () => {
    const rains = Array.from({ length: 12 }, () => 0);
    expect(rainSentence(reading({ rains, annualRain: 0 }))).toBe("under 10 mm a year");
  });
});
