const fs = require('fs');
const path = require('path');

/**
 * Normalize text for comparison by:
 * - Converting to lowercase
 * - Removing punctuation and extra whitespace
 * - Removing common variations
 */
function normalizeText(text) {
  return text
    .toLowerCase()
    .replace(/[.,;:!?()„""''']/g, '') // Remove punctuation
    .replace(/\s+/g, ' ') // Normalize whitespace
    .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss') // Normalize umlauts
    .trim();
}

/**
 * Calculate similarity between two strings (Jaccard similarity on word sets)
 */
function calculateSimilarity(text1, text2) {
  const words1 = new Set(normalizeText(text1).split(' '));
  const words2 = new Set(normalizeText(text2).split(' '));
  
  const intersection = new Set([...words1].filter(x => words2.has(x)));
  const union = new Set([...words1, ...words2]);
  
  return intersection.size / union.size;
}

/**
 * Match a PDF question to a web-scraped question based on options similarity
 */
function findMatchingQuestion(pdfQuestion, webQuestions) {
  let bestMatch = null;
  let bestScore = 0;
  
  for (const webQuestion of webQuestions) {
    // Compare options - calculate average similarity
    let totalSimilarity = 0;
    let matchCount = 0;
    
    // For each PDF option, find the best matching web option
    for (const pdfOption of pdfQuestion.options) {
      let bestOptionSimilarity = 0;
      
      for (const webOption of webQuestion.options) {
        const similarity = calculateSimilarity(pdfOption, webOption);
        bestOptionSimilarity = Math.max(bestOptionSimilarity, similarity);
      }
      
      totalSimilarity += bestOptionSimilarity;
      matchCount++;
    }
    
    const avgSimilarity = totalSimilarity / matchCount;
    
    // If this is the best match so far and meets minimum threshold
    if (avgSimilarity > bestScore && avgSimilarity > 0.7) { // 70% similarity threshold
      bestScore = avgSimilarity;
      bestMatch = webQuestion;
    }
  }
  
  return { match: bestMatch, score: bestScore };
}

/**
 * Map PDF options to web options to find the correct answer index
 */
function mapAnswerIndex(pdfQuestion, webQuestion) {
  // Find which PDF option matches the web's correct answer
  const webCorrectAnswer = webQuestion.options[webQuestion.answerIndex];
  
  let bestMatchIndex = 0;
  let bestSimilarity = 0;
  
  pdfQuestion.options.forEach((pdfOption, index) => {
    const similarity = calculateSimilarity(pdfOption, webCorrectAnswer);
    if (similarity > bestSimilarity) {
      bestSimilarity = similarity;
      bestMatchIndex = index;
    }
  });
  
  return {
    answerIndex: bestMatchIndex,
    answerText: pdfQuestion.options[bestMatchIndex],
    confidence: bestSimilarity
  };
}

async function matchAnswers() {
  console.log('📖 Reading questions from both sources...\n');
  
  // Read PDF questions (text-based)
  const pdfQuestionsPath = path.join(__dirname, 'data', 'questions_pdf.json');
  const pdfQuestions = JSON.parse(fs.readFileSync(pdfQuestionsPath, 'utf8'));
  
  // Read web-scraped questions (image-based with correct answers)
  const webQuestionsPath = path.join(__dirname, 'data', 'questions.json');
  const webQuestions = JSON.parse(fs.readFileSync(webQuestionsPath, 'utf8'));
  
  console.log(`PDF Questions: ${pdfQuestions.length}`);
  console.log(`Web Questions: ${webQuestions.length}\n`);
  
  console.log('🔍 Matching questions by comparing options...\n');
  console.log('='.repeat(80));
  
  let matchedCount = 0;
  let highConfidenceCount = 0;
  const updatedQuestions = [];
  
  for (const pdfQuestion of pdfQuestions) {
    console.log(`\nQuestion ${pdfQuestion.id}:`);
    console.log(`  PDF Text: ${pdfQuestion.text.substring(0, 60)}...`);
    
    // Find matching web question
    const { match, score } = findMatchingQuestion(pdfQuestion, webQuestions);
    
    if (match) {
      console.log(`  ✓ Match found! (similarity: ${(score * 100).toFixed(1)}%)`);
      console.log(`    Web Question ID: ${match.id}`);
      
      // Map the answer index from web to PDF
      const { answerIndex, answerText, confidence } = mapAnswerIndex(pdfQuestion, match);
      
      console.log(`    Web Answer Index: ${match.answerIndex} → PDF Answer Index: ${answerIndex}`);
      console.log(`    Answer Text: ${answerText}`);
      console.log(`    Confidence: ${(confidence * 100).toFixed(1)}%`);
      
      // Update the PDF question with correct answer
      updatedQuestions.push({
        ...pdfQuestion,
        answerIndex: answerIndex,
        answerText: answerText,
        matchConfidence: score,
        matchedWebQuestionId: match.id
      });
      
      matchedCount++;
      if (confidence > 0.9) {
        highConfidenceCount++;
      }
    } else {
      console.log(`  ✗ No match found`);
      // Keep original (probably incorrect) answer
      updatedQuestions.push(pdfQuestion);
    }
  }
  
  console.log('\n' + '='.repeat(80));
  console.log('\n📊 MATCHING RESULTS:');
  console.log(`  Total PDF questions: ${pdfQuestions.length}`);
  console.log(`  Matched questions: ${matchedCount}`);
  console.log(`  High confidence (>90%): ${highConfidenceCount}`);
  console.log(`  Match rate: ${((matchedCount / pdfQuestions.length) * 100).toFixed(1)}%`);
  
  // Save updated questions
  const outputPath = path.join(__dirname, 'data', 'questions_pdf_matched.json');
  fs.writeFileSync(outputPath, JSON.stringify(updatedQuestions, null, 2), 'utf8');
  
  console.log(`\n✅ Updated questions saved to: ${outputPath}`);
  console.log(`   File size: ${(fs.statSync(outputPath).size / 1024).toFixed(2)} KB`);
  
  // Show sample of corrected answers
  console.log('\n📋 Sample of corrected answers:\n');
  updatedQuestions.slice(0, 3).forEach(q => {
    console.log(`Question ${q.id}:`);
    console.log(`  Text: ${q.text.substring(0, 60)}...`);
    console.log(`  Options:`);
    q.options.forEach((opt, idx) => {
      const marker = idx === q.answerIndex ? '✓' : ' ';
      console.log(`    ${marker} [${idx}] ${opt.substring(0, 50)}${opt.length > 50 ? '...' : ''}`);
    });
    console.log(`  Correct Answer: [${q.answerIndex}] ${q.answerText.substring(0, 60)}...`);
    if (q.matchConfidence) {
      console.log(`  Match Confidence: ${(q.matchConfidence * 100).toFixed(1)}%`);
    }
    console.log();
  });
}

matchAnswers()
  .then(() => {
    console.log('✅ Answer matching completed successfully!');
    process.exit(0);
  })
  .catch(error => {
    console.error('❌ Error during answer matching:', error);
    process.exit(1);
  });
