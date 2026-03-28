# AstroVet - AI-Powered Exoplanet Vetting App

AstroVet is a modern, web-based application designed to streamline the exoplanet vetting process. It transitions traditional manual parameter-entry workflows to a smart, image-first approach using artificial intelligence. 

By allowing astronomers and researchers to upload telescope lightcurve images, AstroVet leverages the power of the Gemini Vision API to automatically analyze these images. It provides planetary classification, confidence scoring, and intelligent follow-up recommendations to significantly speed up exoplanet discovery.

## Features

- **AI-Powered Image Analysis**: Upload lightcurve images from telescopes and get instant automated analysis using the Gemini Vision API.
- **Planetary Classification**: Receive AI-driven classifications and confidence scores for potential exoplanet candidates.
- **Follow-up Recommendations**: Get actionable insights and recommendations on whether to pursue further observations of candidates.
- **Manual Analysis Mode**: For detailed, hands-on vetting, users can switch to manual mode which includes:
  - Transit modeling
  - CSV data parsing
  - Secondary eclipse detection
  - Centroid shift analysis

## Project Structure

- `index.html` - The main entry point and UI layout of the application.
- `style.css` - Stylesheet defining the visual aesthetics, layouts, and responsive design of AstroVet.
- `app.js` - Core application logic, handling image uploads, Gemini Vision API integration, and manual analysis tools.

## Getting Started

1. Clone or download the repository.
2. Open `index.html` in your web browser.
3. Replace any placeholder API keys in `app.js` with your actual Gemini API key if required for the vision features to function.

## Technologies Used

- HTML5
- CSS3
- JavaScript (Vanilla)
- Gemini Vision API
