const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

// Helper function to wait (replacement for deprecated waitForTimeout)
function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function scrapeQuestions() {
  console.log('Starting browser...');
  
  // Try to use system Chrome if available, otherwise use bundled Chrome
  let launchOptions = { 
    headless: false, // Set to false to see what's happening
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  };
  
  // Try to find system Chrome on macOS
  const possibleChromePaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ];
  
  for (const chromePath of possibleChromePaths) {
    if (require('fs').existsSync(chromePath)) {
      console.log(`Using system Chrome at: ${chromePath}`);
      launchOptions.executablePath = chromePath;
      break;
    }
  }
  
  const browser = await puppeteer.launch(launchOptions);
  
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    
    console.log('Navigating to website...');
    await page.goto('https://oet.bamf.de/ords/oetut/f?p=514:1::::::', {
      waitUntil: 'networkidle2',
      timeout: 60000
    });
    
    // Wait for the page to load
    await wait(5000);
    
    // First, let's see what's on the page
    const pageContent = await page.evaluate(() => {
      return {
        html: document.body.innerHTML.substring(0, 5000),
        text: document.body.innerText.substring(0, 2000),
        url: window.location.href
      };
    });
    
    console.log('Page URL:', pageContent.url);
    console.log('Page preview:', pageContent.text.substring(0, 500));
    
    // Check if we need to select a state first
    const needsStateSelection = await page.evaluate(() => {
      return document.body.innerText.includes('Bundesland') || 
             document.body.innerText.includes('Wählen Sie zunächst');
    });
    
    if (needsStateSelection) {
      console.log('\n📍 State selection page detected. Selecting Bayern...');
      
      // Step 1: Select "Bayern" from the dropdown
      const bayernSelected = await page.evaluate(() => {
        const select = document.querySelector('select');
        if (select) {
          const options = Array.from(select.options);
          for (const opt of options) {
            if (opt.text.includes('Bayern')) {
              select.value = opt.value;
              select.dispatchEvent(new Event('change', { bubbles: true }));
              return true;
            }
          }
        }
        return false;
      });
      
      if (bayernSelected) {
        console.log('  ✅ Selected Bayern from dropdown');
        await wait(2000);
      } else {
        console.log('  ⚠️  Could not find Bayern in dropdown, trying first option...');
        await page.evaluate(() => {
          const select = document.querySelector('select');
          if (select && select.options.length > 0) {
            select.value = select.options[0].value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
        await wait(2000);
      }
      
      // Step 2: Click on "Zum Fragenkatalog" button
      console.log('  → Looking for "Zum Fragenkatalog" button...');
      const katalogClicked = await page.evaluate(() => {
        const allClickable = Array.from(document.querySelectorAll('a, button, input[type="button"], input[type="submit"]'));
        for (const elem of allClickable) {
          const text = (elem.textContent || elem.innerText || elem.value || '').trim();
          if (text.includes('Zum Fragenkatalog') || text.includes('Fragenkatalog')) {
            elem.click();
            return true;
          }
        }
        return false;
      });
      
      if (katalogClicked) {
        console.log('  ✅ Clicked "Zum Fragenkatalog" button');
        await wait(4000);
      } else {
        console.log('  ⚠️  Could not find "Zum Fragenkatalog" button');
        // Try to find any button that might lead to questions
        await page.evaluate(() => {
          const buttons = Array.from(document.querySelectorAll('a, button, input[type="button"], input[type="submit"]'));
          for (const btn of buttons) {
            const text = (btn.textContent || btn.innerText || btn.value || '').toLowerCase();
            if (text.includes('frage') || text.includes('katalog') || text.includes('start')) {
              btn.click();
              return;
            }
          }
        });
        await wait(4000);
      }
      
      // Check if we're now on a questions page
      const isQuestionsPage = await page.evaluate(() => {
        return document.querySelector('#AUFGABENSTELLUNG_BILD') !== null ||
               document.querySelector('[id*="AUFGABENSTELLUNG"]') !== null ||
               document.querySelector('[class*="AUFGABENSTELLUNG"]') !== null;
      });
      
      if (isQuestionsPage) {
        console.log('  ✅ Successfully navigated to questions page!');
      } else {
        console.log('  ⚠️  Questions page not detected, will try to extract anyway...');
      }
    }
    
    const questions = [];
    let questionId = 1;
    let seenQuestions = new Set();
    let attempts = 0;
    const maxAttempts = 350;
    const maxQuestions = 350; // Extract all questions (310 total: 300 general + 10 Bayern)
    
    console.log('\n═══════════════════════════════════════════════════════════');
    console.log('Starting to extract ALL questions (310 total)');
    console.log('═══════════════════════════════════════════════════════════\n');
    
    while (attempts < maxAttempts) {
      attempts++;
      
      const currentUrl = page.url();
      console.log(`\n${'='.repeat(60)}`);
      console.log(`[Attempt ${attempts}/${maxAttempts}] Processing page...`);
      console.log(`Progress: ${questions.length}/${maxQuestions} questions extracted`);
      console.log(`Current URL: ${currentUrl.substring(0, 80)}...`);
      console.log(`${'='.repeat(60)}`);
      
      try {
        console.log('  ⏳ Waiting for page to stabilize...');
        await wait(2000);
        
        // Extract all data from current page
        console.log('  🔍 Extracting data from page...');
        const pageData = await page.evaluate(() => {
          const data = {
            question: null,
            options: [],
            correctAnswer: -1,
            questionNumber: null,
            allText: document.body.innerText
          };
          
          // Try to find question text - look for common patterns
          const textNodes = [];
          const walker = document.createTreeWalker(
            document.body,
            NodeFilter.SHOW_TEXT,
            null,
            false
          );
          
          let node;
          while (node = walker.nextNode()) {
            const text = node.textContent.trim();
            if (text.length > 30 && text.length < 500) {
              textNodes.push(text);
            }
          }
          
          // Find question from image inside AUFGABENSTELLUNG_BILD (as per user instructions)
          const aufgabenstellung = document.querySelector('#AUFGABENSTELLUNG_BILD') ||
                                   document.querySelector('[id*="AUFGABENSTELLUNG"]') ||
                                   document.querySelector('[class*="AUFGABENSTELLUNG"]') ||
                                   document.querySelector('span[id*="AUFGABENSTELLUNG"]');
          
          if (aufgabenstellung) {
            // Look for an image inside AUFGABENSTELLUNG_BILD
            const img = aufgabenstellung.querySelector('img');
            if (img) {
              // Use the fully qualified image URL as the question identifier
              let imageUrl = img.src;
              
              // Convert relative URL to absolute URL if needed
              if (imageUrl && !imageUrl.startsWith('http')) {
                // If it's a relative URL, make it absolute
                const baseUrl = window.location.origin;
                if (imageUrl.startsWith('/')) {
                  imageUrl = baseUrl + imageUrl;
                } else {
                  imageUrl = baseUrl + '/' + imageUrl;
                }
              }
              
              // Store the full image URL as the question
              data.question = imageUrl;
              data.imageSrc = imageUrl;
              data.hasImage = true;
            } else {
              // No image: get text directly from the element
              let questionText = aufgabenstellung.textContent?.trim() || aufgabenstellung.innerText?.trim();
              if (questionText && questionText.length > 20) {
                questionText = questionText.replace(/\s+/g, ' ').trim();
                data.question = questionText;
                data.hasImage = false;
              }
            }
          }
          
          // Fallback: look in other common question containers
          if (!data.question) {
            const questionSelectors = [
              '.t1Question',
              '.question',
              '[class*="question"]',
              'td[align="left"]',
              '.t1Data',
              'p',
              'div[class*="content"]',
              'div[class*="text"]'
            ];
            
            for (const selector of questionSelectors) {
              const elements = document.querySelectorAll(selector);
              for (const el of elements) {
                const text = el.textContent?.trim();
                if (text && text.length > 30 && text.length < 500 &&
                    !text.includes('Bundesland') && !text.includes('Navigation') &&
                    !text.includes('Startseite') && !text.match(/^[\d\s]+$/)) {
                  if (text.includes('?') || text.includes('weil') || 
                      text.includes('In Deutschland') || text.includes('Deutschland')) {
                    data.question = text;
                    break;
                  }
                }
              }
              if (data.question) break;
            }
          }
          
          // Final fallback: use textNodes approach
          if (!data.question) {
            const potentialQuestions = textNodes.filter(t => 
              t.length > 30 && 
              t.length < 500 &&
              !t.includes('Bundesland') &&
              !t.includes('Navigation') &&
              !t.includes('Startseite') &&
              !t.match(/^[\d\s]+$/) &&
              (t.includes('?') || t.includes('weil') || t.includes('In Deutschland'))
            );
            
            if (potentialQuestions.length > 0) {
              data.question = potentialQuestions[0];
            }
          }
          
          // Extract options from table cells with headers="ANTWORT" (as per user instructions)
          const answerCells = document.querySelectorAll('td[headers="ANTWORT"]');
          answerCells.forEach(cell => {
            const optionText = cell.textContent?.trim();
            if (optionText && optionText.length > 3) {
              const cleanText = optionText.replace(/^\d+\.\s*/, '').trim();
              if (cleanText && !data.options.includes(cleanText)) {
                data.options.push(cleanText);
              }
            }
          });
          
          // Find correct answer from table cell with headers="RICHTIGE_ANTWORT"
          // Check all rows: if a row has RICHTIGE_ANTWORT cell with "richtige Antwort", 
          // then the ANTWORT cell in that same row is the correct answer
          const allRows = document.querySelectorAll('tr');
          let correctIndex = -1;
          
          for (const row of allRows) {
            const richtigeAntwortCell = row.querySelector('td[headers="RICHTIGE_ANTWORT"]');
            const antwortCell = row.querySelector('td[headers="ANTWORT"]');
            
            if (richtigeAntwortCell && antwortCell) {
              const richtigeText = richtigeAntwortCell.textContent?.trim().toLowerCase();
              const antwortText = antwortCell.textContent?.trim();
              
              // Check if this row has "richtige Antwort" in the RICHTIGE_ANTWORT cell
              if (richtigeText && richtigeText.includes('richtige antwort')) {
                // Find which option matches the ANTWORT text from this row
                const normalizeText = (text) => text.toLowerCase().replace(/[.,;:!?]/g, '').replace(/\s+/g, ' ').trim();
                const normalizedAntwort = normalizeText(antwortText);
                
                for (let i = 0; i < data.options.length; i++) {
                  const opt = data.options[i];
                  const normalizedOpt = normalizeText(opt);
                  
                  if (normalizedAntwort === normalizedOpt || 
                      normalizedAntwort.includes(normalizedOpt) || 
                      normalizedOpt.includes(normalizedAntwort)) {
                    correctIndex = i;
                    break;
                  }
                }
                
                if (correctIndex >= 0) {
                  break;
                }
              }
            }
          }
          
          // Fallback: if RICHTIGE_ANTWORT cell exists and contains the answer text directly
          if (correctIndex < 0) {
            const correctAnswerCell = document.querySelector('td[headers="RICHTIGE_ANTWORT"]');
            if (correctAnswerCell) {
              const correctAnswerText = correctAnswerCell.textContent?.trim();
              if (correctAnswerText) {
                const normalizeText = (text) => text.toLowerCase().replace(/[.,;:!?]/g, '').replace(/\s+/g, ' ').trim();
                const normalizedCorrect = normalizeText(correctAnswerText);
                
                for (let i = 0; i < data.options.length; i++) {
                  const opt = data.options[i];
                  const normalizedOpt = normalizeText(opt);
                  
                  if (normalizedCorrect === normalizedOpt || 
                      normalizedCorrect.includes(normalizedOpt) || 
                      normalizedOpt.includes(normalizedCorrect)) {
                    correctIndex = i;
                    break;
                  }
                }
              }
            }
          }
          
          if (correctIndex >= 0) {
            data.correctAnswer = correctIndex;
          }
          
          // Fallback: Extract options from radio buttons if table cells didn't work
          if (data.options.length === 0) {
            const radioInputs = Array.from(document.querySelectorAll('input[type="radio"]'));
            radioInputs.forEach((input, index) => {
              let optionText = '';
              
              // Try to find associated label
              if (input.id) {
                const label = document.querySelector(`label[for="${input.id}"]`);
                if (label) {
                  optionText = label.textContent.trim();
                }
              }
              
              // If no label, try parent element
              if (!optionText) {
                const parent = input.parentElement;
                if (parent) {
                  optionText = parent.textContent.trim().replace(/^\d+\.\s*/, '');
                }
              }
              
              if (optionText && optionText.length > 3) {
                optionText = optionText.replace(/^\d+\.\s*/, '').trim();
                if (!data.options.includes(optionText)) {
                  data.options.push(optionText);
                }
              }
              
              // Check if this is the correct answer
              if (input.checked || input.getAttribute('data-correct') === 'true') {
                data.correctAnswer = data.options.length - 1;
              }
            });
          }
          
          // Try to find question number
          const numberMatch = data.allText.match(/Frage\s+(\d+)/i) || 
                             data.allText.match(/(\d+)\s*\/\s*\d+/);
          if (numberMatch) {
            data.questionNumber = parseInt(numberMatch[1]);
          }
          
          return data;
        });
        
        console.log(`  → Found question: ${pageData.question ? 'Yes' : 'No'}`);
        if (pageData.question) {
          if (pageData.hasImage) {
            console.log(`     Question (Image URL): ${pageData.question}`);
          } else {
            console.log(`     Question: ${pageData.question.substring(0, 80)}...`);
          }
        } else {
          // Debug: show what elements we found
          const debugInfo = await page.evaluate(() => {
            const aufgaben = document.querySelector('#AUFGABENSTELLUNG_BILD') ||
                            document.querySelector('[id*="AUFGABENSTELLUNG"]');
            return {
              hasAufgabenstellung: aufgaben !== null,
              aufgabenText: aufgaben ? aufgaben.textContent?.substring(0, 100) : null,
              allSpans: Array.from(document.querySelectorAll('span')).slice(0, 5).map(s => ({
                id: s.id,
                text: s.textContent?.substring(0, 50)
              }))
            };
          });
          console.log(`     Debug: AUFGABENSTELLUNG_BILD found: ${debugInfo.hasAufgabenstellung}`);
          if (debugInfo.aufgabenText) {
            console.log(`     Debug: AUFGABENSTELLUNG text: ${debugInfo.aufgabenText}...`);
          }
        }
        console.log(`  → Found options: ${pageData.options.length}`);
        if (pageData.options.length > 0 && pageData.options.length <= 4) {
          pageData.options.forEach((opt, idx) => {
            console.log(`     Option ${idx + 1}: ${opt.substring(0, 60)}...`);
          });
        }
        if (pageData.questionNumber) {
          console.log(`  → Question number: ${pageData.questionNumber}`);
        }
        
        // Process the extracted data
        if (pageData.question && pageData.options.length >= 2) {
          // Get the correct answer index
          let correctIndex = pageData.correctAnswer;
          
          // Get the answer text from the options array
          const answerText = correctIndex >= 0 && correctIndex < pageData.options.length 
            ? pageData.options[correctIndex] 
            : (pageData.options.length > 0 ? pageData.options[0] : '');
          
          console.log(`  → Correct answer index: ${correctIndex >= 0 ? correctIndex : 'not found'}`);
          if (correctIndex >= 0) {
            console.log(`  → Correct answer text: ${answerText}`);
          }
          
          // Determine category (Bayern questions might have different indicators)
          const category = 'general'; // Default to general, can be updated if Bayern-specific logic is needed
          
          questions.push({
            id: questionId++,
            imageUrl: pageData.question, // Full image URL
            options: pageData.options.slice(0, 4),
            answerIndex: correctIndex >= 0 ? correctIndex : 0,
            answerText: answerText,
            category: category
          });
          
          console.log(`\n  ✓ SUCCESS! Question ${questionId - 1} extracted:`);
          console.log(`    Image URL: ${pageData.question}`);
          console.log(`    Options: ${pageData.options.length}`);
          pageData.options.forEach((opt, idx) => {
            const marker = idx === correctIndex ? '✓' : ' ';
            console.log(`    ${marker} [${idx}] ${opt.substring(0, 60)}${opt.length > 60 ? '...' : ''}`);
          });
          console.log(`    Correct Answer Index: ${correctIndex >= 0 ? correctIndex : '0 (default)'}`);
          console.log(`    Correct Answer Text: ${answerText}`);
          
          // Stop if we've reached the limit
          if (questions.length >= maxQuestions) {
            console.log(`\n✅ Reached limit of ${maxQuestions} questions. Stopping...`);
            break;
          }
        } else {
          console.log(`  ⚠ No valid question found on this page`);
          if (!pageData.question) {
            console.log(`    - Missing question text`);
          }
          if (pageData.options.length < 2) {
            console.log(`    - Not enough options (found ${pageData.options.length}, need at least 2)`);
          }
        }
        
        // Stop if we've reached the limit
        if (questions.length >= maxQuestions) {
          break;
        }
        
        // Navigate to next question
        console.log(`  → Navigating to next question...`);
        const navigated = await navigateToNext(page);
        
        if (!navigated) {
          console.log(`\n⚠ Could not navigate further. Extracted ${questions.length} questions.`);
          break;
        } else {
          console.log(`  ✓ Navigation successful`);
        }
        
        // Check if we've seen this question before (loop detection)
        await wait(2000);
        
      } catch (error) {
        console.log(`\n  ❌ Error on attempt ${attempts}:`, error.message);
        console.log(`  → Attempting to recover...`);
        await wait(2000);
        
        // Try to recover by navigating
        try {
          await navigateToNext(page);
          console.log(`  ✓ Recovery navigation successful`);
        } catch (e) {
          console.log(`  ❌ Navigation recovery failed: ${e.message}`);
        }
      }
    }
    
    console.log(`\n\n${'='.repeat(60)}`);
    console.log(`📊 SCRAPING COMPLETE`);
    console.log(`${'='.repeat(60)}`);
    console.log(`Extracted ${questions.length} questions total.`);
    console.log(`Attempts made: ${attempts}`);
    console.log(`Success rate: ${questions.length > 0 ? ((questions.length / attempts) * 100).toFixed(1) : 0}%`);
    
    // Save to JSON file
    console.log(`\n💾 Saving questions to JSON file...`);
    const outputPath = path.join(__dirname, 'data', 'questions.json');
    fs.writeFileSync(outputPath, JSON.stringify(questions, null, 2), 'utf8');
    console.log(`✅ Questions saved to: ${outputPath}`);
    console.log(`   File size: ${(fs.statSync(outputPath).size / 1024).toFixed(2)} KB`);
    
    return questions;
    
  } catch (error) {
    console.error('Error during scraping:', error);
    throw error;
  } finally {
    await browser.close();
    console.log('Browser closed.');
  }
}

async function findCorrectAnswer(page, numOptions) {
  // Try to find which option is correct by looking for visual indicators
  // or by clicking and checking the response
  try {
    const correctIndex = await page.evaluate((num) => {
      // Look for checked radio button
      const checked = document.querySelector('input[type="radio"]:checked');
      if (checked) {
        const allRadios = Array.from(document.querySelectorAll('input[type="radio"]'));
        const groupName = checked.name;
        const groupRadios = allRadios.filter(r => r.name === groupName);
        return groupRadios.indexOf(checked);
      }
      
      // Look for elements with green color or checkmark
      const greenElements = Array.from(document.querySelectorAll('*')).filter(el => {
        const style = window.getComputedStyle(el);
        return style.color.includes('green') || 
               style.backgroundColor.includes('green') ||
               el.textContent.includes('✓') ||
               el.textContent.includes('✅');
      });
      
      if (greenElements.length > 0) {
        // Try to find which option this corresponds to
        return 0; // Default
      }
      
      return -1;
    }, numOptions);
    
    return correctIndex;
  } catch (e) {
    return -1;
  }
}

async function navigateToNext(page) {
  try {
    console.log('    [Navigation] Looking for navigation elements...');
    const navigated = await page.evaluate(() => {
      // Note: console.log here won't show in Node.js console, only in browser console
      // Look for "Weiter" button or next link
      const allClickable = Array.from(document.querySelectorAll('a, button, input[type="button"], input[type="submit"]'));
      
      for (const elem of allClickable) {
        const text = (elem.textContent || elem.innerText || elem.value || '').toLowerCase().trim();
        const href = elem.href || '';
        const onclick = elem.getAttribute('onclick') || '';
        
        if (text.includes('weiter') || 
            text.includes('next') || 
            text === '>' ||
            text.includes('nächste') ||
            href.includes('f?p=514') ||
            onclick.includes('next')) {
          elem.click();
          return true;
        }
      }
      
      // Try APEX pagination
      const apexLinks = document.querySelectorAll('a[href*="f?p="]');
      for (let i = apexLinks.length - 1; i >= 0; i--) {
        const link = apexLinks[i];
        const text = link.textContent?.toLowerCase() || '';
        if (text.includes('>') || text.includes('weiter') || i === apexLinks.length - 1) {
          link.click();
          return true;
        }
      }
      
      return false;
    });
    
    if (navigated) {
      console.log('    [Navigation] Found and clicked navigation element');
    } else {
      console.log('    [Navigation] No navigation element found, trying keyboard...');
    }
    
    if (navigated) {
      await wait(2000);
      return true;
    }
    
    // Fallback: try keyboard
    console.log('    [Navigation] Using keyboard navigation (ArrowRight)');
    await page.keyboard.press('ArrowRight');
      await wait(1000);
    return true;
    
  } catch (e) {
    return false;
  }
}

// Run the scraper
scrapeQuestions()
  .then(() => {
    console.log('Scraping completed successfully!');
    process.exit(0);
  })
  .catch(error => {
    console.error('Scraping failed:', error);
    process.exit(1);
  });

